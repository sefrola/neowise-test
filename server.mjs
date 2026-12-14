import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const ALLOWED_TOPICS = new Set(["delivery", "pricing", "other"]);
const AI_TIMEOUT_MS = 300;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function isValidAiResult(data) {
  return (
      data !== null &&
      typeof data === "object" &&
      ALLOWED_TOPICS.has(data.topic) &&
      typeof data.draft === "string" &&
      data.draft.trim().length > 0
  );
}

async function handleTriage(request, response) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);

  let payload;
  try {
    payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return json(response, 400, { status: "invalid_input" });
  }

  if (!payload || typeof payload !== "object" || typeof payload.text !== "string" || payload.text.trim().length === 0) {
    return json(response, 400, { status: "invalid_input" });
  }

  const clientAbort = new AbortController();
  request.on("close", () => clientAbort.abort());
  const signal = AbortSignal.any([AbortSignal.timeout(AI_TIMEOUT_MS), clientAbort.signal]);

  try {
    const rawOutput = await classify(payload.text, { signal });
    const parsed = JSON.parse(rawOutput);

    if (!isValidAiResult(parsed)) {
      return json(response, 200, { status: "manual_review", topic: null, draft: null });
    }

    return json(response, 200, {
      status: "ready",
      topic: parsed.topic,
      draft: parsed.draft,
    });
  } catch {
    return json(response, 200, { status: "manual_review", topic: null, draft: null });
  }
}

export function createAppServer() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response);
    } catch {
      json(response, 500, { status: "server_error" });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  createAppServer().listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
