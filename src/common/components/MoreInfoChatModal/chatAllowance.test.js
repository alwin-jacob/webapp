import {
  allowanceKey,
  COOLDOWN_MS,
  countReply,
  isCoolingDown,
  loadAllowance,
  withQuestionLock,
} from "./chatAllowance";

const request = { requestId: "example" };
const viewer = "viewer";
const key = allowanceKey(request, viewer);

beforeEach(() => {
  localStorage.clear();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it("starts a single 30-minute cooldown at the fifth successful reply", () => {
  for (let n = 1; n <= 4; n++) {
    expect(countReply(key).remaining).toBe(5 - n);
    expect(isCoolingDown(request, viewer)).toBe(false);
  }
  const end = Date.now() + COOLDOWN_MS;
  expect(countReply(key)).toEqual({ remaining: 0, expiresAt: end });
  jest.advanceTimersByTime(COOLDOWN_MS - 1);
  expect(isCoolingDown(request, viewer)).toBe(true);
  expect(countReply(key).expiresAt).toBe(end);
  jest.advanceTimersByTime(1);
  expect(isCoolingDown(request, viewer)).toBe(false);
  expect(loadAllowance(key).remaining).toBe(5);
});

it("isolates requests and viewers without storing the chat", () => {
  countReply(key);
  expect(loadAllowance(allowanceKey(request, "other")).remaining).toBe(5);
  expect(loadAllowance(allowanceKey({ id: "other" }, viewer)).remaining).toBe(
    5,
  );
  expect(allowanceKey({ req_id: "example" }, viewer)).toBe(key);
  expect(JSON.parse(localStorage.getItem(key))).toEqual({
    remaining: 4,
    expiresAt: null,
  });
});

it("recovers from invalid storage and ignores missing identities", () => {
  localStorage.setItem(key, "{");
  expect(loadAllowance(key).remaining).toBe(5);
  expect(allowanceKey({}, viewer)).toBeNull();
  expect(allowanceKey(request, null)).toBeNull();
});

it("retains the balance in memory if browser storage is blocked", () => {
  const privateKey = allowanceKey({ id: "private" }, viewer);
  for (const method of ["getItem", "setItem", "removeItem"]) {
    jest.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
  }
  countReply(privateKey);
  expect(loadAllowance(privateKey).remaining).toBe(4);
  for (let i = 0; i < 4; i++) countReply(privateKey);
  expect(loadAllowance(privateKey).remaining).toBe(0);
  jest.advanceTimersByTime(COOLDOWN_MS);
  expect(loadAllowance(privateKey).remaining).toBe(5);
});

describe("Web Locks", () => {
  afterEach(() => {
    delete navigator.locks;
  });

  it("falls back to the single-tab path when Web Locks are denied", async () => {
    navigator.locks = {
      request: jest
        .fn()
        .mockRejectedValue(new DOMException("Blocked", "SecurityError")),
    };
    const send = jest.fn();
    await withQuestionLock(key, new AbortController().signal, send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(true);
  });

  it("never retries an already started request on a permission error", async () => {
    navigator.locks = { request: (_key, _options, run) => run({ name: key }) };
    const blocked = new DOMException("Blocked", "SecurityError");
    const send = jest.fn().mockRejectedValue(blocked);
    await expect(
      withQuestionLock(key, new AbortController().signal, send),
    ).rejects.toBe(blocked);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
