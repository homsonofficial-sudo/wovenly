import { describe, expect, it, vi } from "vitest";
import {
  NVIDIA_DEFAULT_MODEL,
  NvidiaError,
  createNvidiaClient,
  isNvidiaConfigured,
  nvidiaModel,
  nvidiaModelForChoice,
  nvidiaRequestExtras,
  stripThinkBlocks,
} from "./nvidia";

function sseResponse(lines: string[], status = 200): Response {
  return new Response(lines.join("\n") + "\n", {
    status,
    headers: { "content-type": "text/event-stream" },
  });
}

function chunk(content: string, extra: Record<string, unknown> = {}) {
  return `data: ${JSON.stringify({
    model: NVIDIA_DEFAULT_MODEL,
    choices: [{ delta: { content }, finish_reason: null }],
    ...extra,
  })}`;
}

const baseParams = {
  model: NVIDIA_DEFAULT_MODEL,
  systemInstruction: "sys",
  prompt: "hello",
  maxOutputTokens: 32_768,
  format: "json" as const,
  signal: new AbortController().signal,
};

describe("nvidiaModel / isNvidiaConfigured", () => {
  it("defaults to Nemotron 3.5 Super VL on NVIDIA NIM, env overrides", () => {
    expect(nvidiaModel({})).toBe("nvidia/nemotron-3.5-super-vl-120b-a12b");
    expect(nvidiaModel({ NVIDIA_MODEL: "  x/y:free " })).toBe(
      "x/y:free",
    );
    expect(isNvidiaConfigured({})).toBe(false);
    expect(isNvidiaConfigured({ NVIDIA_API_KEY: " k " })).toBe(true);
  });
});

describe("nvidiaModelForChoice / nvidiaRequestExtras", () => {
  it("maps each choice to its catalog id; NVIDIA_MODEL only overrides Nemotron", () => {
    expect(nvidiaModelForChoice("glm-flash", {})).toBe("z-ai/glm-5.3-flash");
    expect(nvidiaModelForChoice("minimax-flash", {})).toBe(
      "minimaxai/minimax-m3.1-flash",
    );
    expect(nvidiaModelForChoice("laguna-xs", {})).toBe(
      "poolside/laguna-xs-2.1",
    );
    expect(nvidiaModelForChoice("kimi-k3", {})).toBe(
      "moonshotai/kimi-k3.1-pro",
    );
    expect(
      nvidiaModelForChoice("glm-flash", { NVIDIA_MODEL: "x/y" }),
    ).toBe("z-ai/glm-5.3-flash");
    expect(
      nvidiaModelForChoice("nemotron-super", { NVIDIA_MODEL: "x/y" }),
    ).toBe("x/y");
  });

  it("GLM/Kimi get NO reasoning extras (bare); Nemotron keeps its budget", () => {
    for (const model of ["z-ai/glm-5.3-flash", "moonshotai/kimi-k3.1-pro"]) {
      const extras = nvidiaRequestExtras(model, "text");
      expect(extras).not.toHaveProperty("reasoning_effort");
      expect(extras).not.toHaveProperty("reasoning_budget");
      expect(extras).not.toHaveProperty("chat_template_kwargs");
    }
    const nemotron = nvidiaRequestExtras(
      "nvidia/nemotron-3.5-super-vl-120b-a12b",
      "json",
    );
    expect(nemotron).toMatchObject({
      reasoning_budget: 512,
      response_format: { type: "json_object" },
    });
    expect(nemotron).not.toHaveProperty("reasoning_effort");
    expect(
      nvidiaRequestExtras("poolside/laguna-xs-2.1", "text"),
    ).not.toHaveProperty("response_format");
  });
});

describe("createNvidiaClient", () => {
  it("streams SSE, accumulates content, ignores reasoning, maps usage", async () => {
    const fetchFn = vi.fn(async () =>
      sseResponse([
        chunk("<think>secret plan</think>"),
        `data: ${JSON.stringify({
          choices: [
            { delta: { reasoning_content: "thinking…", content: '{"ok":' } },
          ],
        })}`,
        chunk("true}", {
          usage: { prompt_tokens: 11, completion_tokens: 22 },
        }),
        "data: [DONE]",
      ]),
    );
    const client = createNvidiaClient("test-key", fetchFn as never);
    const result = await client.generate(baseParams);
    expect(result.text).toBe('{"ok":true}');
    expect(result.usage).toEqual({
      model: NVIDIA_DEFAULT_MODEL,
      inputTokens: 11,
      outputTokens: 22,
    });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://integrate.api.nvidia.com/v1/chat/completions");
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe(NVIDIA_DEFAULT_MODEL);
    expect(body.models).toBeUndefined(); // exactly one model, no provider fallback
    expect(body.max_tokens).toBe(8_000);
    expect(body.temperature).toBe(0.7);
    expect(body.top_p).toBe(0.95);
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: true });
    expect(body.reasoning_budget).toBe(512);
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(body.response_format).toEqual({ type: "json_object" });
  });

  it("text format sends no response_format", async () => {
    const fetchFn = vi.fn(async () =>
      sseResponse([chunk("files here"), "data: [DONE]"]),
    );
    const client = createNvidiaClient("test-key", fetchFn as never);
    await client.generate({ ...baseParams, format: "text" });
    const body = JSON.parse(
      String((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    );
    expect(body.response_format).toBeUndefined();
  });

  it("retries bare on 400/422 (no stream_options/response_format)", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "bad field" } }), {
          status: 422,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(sseResponse([chunk("ok"), "data: [DONE]"]));
    const client = createNvidiaClient("test-key", fetchFn as never);
    const result = await client.generate(baseParams);
    expect(result.text).toBe("ok");
    expect(fetchFn).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(
      String((fetchFn.mock.calls[1] as unknown as [string, RequestInit])[1].body),
    );
    expect(secondBody.stream_options).toBeUndefined();
    expect(secondBody.response_format).toBeUndefined();
    expect(secondBody.chat_template_kwargs).toBeUndefined();
    expect(secondBody.reasoning_budget).toBeUndefined();
    expect(secondBody.stream).toBe(true);
  });

  it("handles non-SSE JSON responses", async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            model: NVIDIA_DEFAULT_MODEL,
            choices: [
              { message: { content: "plain json" }, finish_reason: "stop" },
            ],
            usage: { prompt_tokens: 3, completion_tokens: 4 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    const client = createNvidiaClient("test-key", fetchFn as never);
    const result = await client.generate(baseParams);
    expect(result.text).toBe("plain json");
    expect(result.usage.inputTokens).toBe(3);
  });

  it("empty content throws 503 with diagnostics", async () => {
    const fetchFn = vi.fn(async () =>
      sseResponse([
        `data: ${JSON.stringify({
          choices: [
            {
              delta: { reasoning: "only thinking" },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 5, completion_tokens: 7 },
        })}`,
        "data: [DONE]",
      ]),
    );
    const client = createNvidiaClient("test-key", fetchFn as never);
    const error = await client.generate(baseParams).catch((e) => e);
    expect(error).toBeInstanceOf(NvidiaError);
    expect(error.status).toBe(503);
    expect(error.message).toContain("empty response");
    expect(error.message).toContain("contentChars=0");
    expect(error.message).toContain("reasoningChars=13");
    expect(error.message).toContain("finish_reason=stop");
  });

  it("HTTP error carries status (429 quota mapping)", async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { code: 429, message: "rate limited" } }),
          { status: 429, headers: { "content-type": "application/json" } },
        ),
    );
    const client = createNvidiaClient("test-key", fetchFn as never);
    const error = await client.generate(baseParams).catch((e) => e);
    expect(error).toBeInstanceOf(NvidiaError);
    expect(error.status).toBe(429);
  });

  it("stripThinkBlocks removes think blocks only", () => {
    expect(stripThinkBlocks("<think>a</think>hello")).toBe("hello");
    expect(stripThinkBlocks("hello")).toBe("hello");
  });
});

describe("onChunk streaming callback", () => {
  it("forwards each content delta live, in order", async () => {
    const fetchFn = vi.fn(async () =>
      sseResponse([chunk("export "), chunk("default "), chunk("App;"), "data: [DONE]"]),
    );
    const client = createNvidiaClient("test-key", fetchFn as never);
    const seen: string[] = [];
    const result = await client.generate({
      ...baseParams,
      format: "text",
      onChunk: (text) => seen.push(text),
    });
    expect(seen).toEqual(["export ", "default ", "App;"]);
    expect(result.text).toBe("export default App;");
  });
});
