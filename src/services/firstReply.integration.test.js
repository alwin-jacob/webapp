import "@testing-library/jest-dom";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { setImmediate } from "node:timers";
import { fetchAuthSession } from "aws-amplify/auth";
import { AxiosError } from "axios";
import api from "./api";
import endpoints from "./endpoints.json";
import RequestButton from "../common/components/RequestButton/RequestButton";
import samples from "./__fixtures__/chatReplies.json";
jest.mock("aws-amplify/auth", () => ({ fetchAuthSession: jest.fn() }));
jest.mock("react-redux", () => ({
  useSelector: (fn) => fn({ auth: { user: { userDbId: "viewer" } } }),
}));
jest.mock("../common/i18n/i18n", () => ({ language: "en" }));
jest.mock("react-markdown", () => {
  function MarkdownMock({ children }) {
    return <div data-testid="markdown">{children}</div>;
  }
  MarkdownMock.propTypes = { children: require("prop-types").node };
  return MarkdownMock;
});
const tick = () => new Promise((resolve) => setImmediate(resolve));
const generic = "An error occurred. We can not fetch the answer.";
const retry = "AI is busy. Please try again shortly.";
const session = { tokens: { idToken: "fixture" } };
const old = api.defaults.adapter;
beforeEach(() => {
  Element.prototype.scrollIntoView = jest.fn();
  localStorage.clear();
  fetchAuthSession.mockReset().mockResolvedValue(session);
});
afterEach(() => {
  api.defaults.adapter = old;
});
function chat(scope) {
  render(
    <RequestButton
      isInfoRequest
      text="Open AI Chat"
      requestData={
        scope === "all"
          ? { requestId: "example", creatorId: "owner" }
          : { id: "example" }
      }
    />,
  );
  fireEvent.click(screen.getByText("Open AI Chat"));
}
it.each([
  ["my", "Example response"],
  ["all", "Example response"],
  ["missing", generic],
  ["empty", generic],
  ["store", generic],
  ["busy", retry],
])("displays the test handler's %s response", async (scenario, expected) => {
  const requests = [];
  api.defaults.adapter = async (config) => {
    requests.push(JSON.parse(config.data));
    return { config, status: 200, data: samples[scenario], headers: {} };
  };
  chat(scenario);
  expect(await screen.findByText(expected)).toBeInTheDocument();
  expect(requests).toEqual([
    {
      user_id: scenario === "all" ? "owner" : "viewer",
      req_id: "example",
      conversation_history: [],
    },
  ]);
});
it("offers a retry when a queued first answer returns HTTP 503 AI_BUSY", async () => {
  let release;
  const refresh = new Promise((resolve) => {
    release = resolve;
  });
  fetchAuthSession.mockResolvedValueOnce(session).mockReturnValueOnce(refresh);
  const calls = [];
  api.defaults.adapter = async (config) => {
    const path = config.url;
    const first = !calls.includes(path);
    calls.push(path);
    if (first)
      throw new AxiosError("fixture", undefined, config, null, {
        status: 401,
        data: {},
      });
    if (path === endpoints.GENERATE_ANSWER_API)
      throw new AxiosError("fixture", undefined, config, null, {
        status: 503,
        data: samples.busy.body,
      });
    return { config, status: 200, data: {}, headers: {} };
  };
  const other = api.get("/fixture");
  await tick();
  chat("my");
  await tick();
  expect(calls).toEqual(["/fixture", endpoints.GENERATE_ANSWER_API]);
  await act(async () => {
    release(session);
    await other;
    await tick();
  });
  expect(calls.filter((x) => x === endpoints.GENERATE_ANSWER_API)).toHaveLength(
    2,
  );
  expect(screen.queryByText(generic)).not.toBeInTheDocument();
  expect(screen.getByText(retry)).toBeInTheDocument();
});

it("retries a failed first answer without charging a question or adding error text to history", async () => {
  const sent = [];
  api.defaults.adapter = async (config) => {
    sent.push(JSON.parse(config.data));
    return {
      config,
      status: 200,
      data: sent.length === 1 ? samples.busy : samples.all,
      headers: {},
    };
  };
  chat("all");
  const retryButton = await screen.findByRole("button", {
    name: "Retry first answer",
  });
  fireEvent.click(retryButton);
  expect(await screen.findByText("Example response")).toBeInTheDocument();
  expect(screen.queryByText(retry)).not.toBeInTheDocument();
  expect(screen.getByTitle("5 questions remaining")).toBeInTheDocument();
  const initial = {
    user_id: "owner",
    req_id: "example",
    conversation_history: [],
  };
  expect(sent).toEqual([initial, initial]);
});
