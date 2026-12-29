/** @jest-environment node */
import { setImmediate } from "node:timers";
import { fetchAuthSession } from "aws-amplify/auth";
import { AxiosError } from "axios";
import api from "./api";
import { moreInformationChat } from "./requestServices";
import endpoints from "./endpoints.json";

jest.mock("aws-amplify/auth", () => ({ fetchAuthSession: jest.fn() }));

const originalAdapter = api.defaults.adapter;
const payload = {
  user_id: "viewer",
  req_id: "example",
  conversation_history: [],
};
const session = { tokens: { idToken: "fixture" } };
const turn = () => new Promise((resolve) => setImmediate(resolve));
const busy = { code: "AI_BUSY", retryable: true };
const success = { statusCode: 200, body: { answer: "Example response" } };

beforeEach(() => {
  fetchAuthSession.mockReset().mockResolvedValue(session);
  globalThis.window = { location: { href: "/requests" } };
});

afterEach(() => {
  api.defaults.adapter = originalAdapter;
  delete globalThis.window;
});

// The real Axios interceptors run. Only session reads and transport are fakes.
// Pause a refresh triggered by another request so the first chat call queues.
async function overlap(status, data, refreshed = session) {
  let release;
  const refresh = new Promise((resolve) => {
    release = resolve;
  });
  fetchAuthSession.mockResolvedValueOnce(session).mockReturnValueOnce(refresh);
  const sent = [];
  let first = true;
  api.defaults.adapter = async (config) => {
    const chat = config.url === endpoints.GENERATE_ANSWER_API;
    if (chat) sent.push(JSON.parse(config.data));
    const initial = chat ? sent.length === 1 : first;
    if (!chat) first = false;
    const response = {
      config,
      headers: {},
      status: initial ? 401 : chat ? status : 200,
      data: initial ? {} : chat ? data : {},
    };
    if (response.status >= 400) {
      throw new AxiosError(
        "Fixture failure",
        undefined,
        config,
        null,
        response,
      );
    }
    return response;
  };
  const other = api.get("/fixture").catch((error) => error);
  await turn();
  expect(fetchAuthSession).toHaveBeenCalledTimes(2);
  const chat = moreInformationChat(payload).catch((error) => error.response);
  await turn();
  expect(sent).toEqual([payload]);
  release(refreshed);
  await other;
  await turn();
  const result = await Promise.race([chat, Promise.resolve("pending")]);
  return { result, sent };
}

it("keeps a successful first answer and the original payload on replay", async () => {
  const { result, sent } = await overlap(200, success);
  expect(result).toEqual(success);
  expect(sent).toEqual([payload, payload]);
});

it("preserves an application-level busy envelope on replay", async () => {
  const envelope = { statusCode: 503, body: busy };
  const { result } = await overlap(200, envelope);
  expect(result).toEqual(envelope);
});

it("preserves the actual HTTP 503 and AI_BUSY instead of the earlier 401", async () => {
  const { result } = await overlap(503, busy);
  expect(result).toMatchObject({ status: 503, data: busy });
});

it("does not send a queued chat request a third time after another 401", async () => {
  const { result, sent } = await overlap(401, {});
  expect(result.status).toBe(401);
  expect(sent).toHaveLength(2);
});

it("settles the queued chat when no session is available", async () => {
  const { result, sent } = await overlap(200, success, null);
  expect(window.location.href).toBe("/login");
  expect(sent).toHaveLength(1);
  expect(result).toMatchObject({ status: 401 });
});
