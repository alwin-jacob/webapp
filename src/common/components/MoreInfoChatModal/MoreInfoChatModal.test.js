import "@testing-library/jest-dom";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import MoreInfoChatModal from "./MoreInfoChatModal";
import { allowanceKey, isCoolingDown, loadAllowance } from "./chatAllowance";

jest.mock("react-redux", () => ({
  useSelector: jest.fn((fn) =>
    fn({
      auth: {
        user: {
          userDbId: "SID-LOGGED-IN-001",
        },
      },
    }),
  ),
}));

jest.mock("../../../services/requestServices", () => ({
  moreInformationChat: jest.fn(),
}));

jest.mock("../../i18n/i18n", () => ({
  language: "en",
}));

jest.mock("react-markdown", () => {
  function MarkdownMock({ children }) {
    return <div data-testid="markdown">{children}</div>;
  }
  MarkdownMock.propTypes = { children: require("prop-types").node };
  return MarkdownMock;
});

// jsdom doesn't implement scrollIntoView
Element.prototype.scrollIntoView = jest.fn();

const { moreInformationChat } = require("../../../services/requestServices");

const mockRequestData = {
  id: "REQ-001",
  requestId: "REQ-00-000-000-0085",
  requesterId: "SID-REQUESTER-001",
  userId: "SID-00-000-000-050",
  subject: "Pick up dry cleaning",
  description: "Need someone to pick up my dry cleaning.",
};

const mockOnClose = jest.fn();
const viewer = "SID-LOGGED-IN-001";
const keyForViewer = allowanceKey(mockRequestData, viewer);

const PLACEHOLDER = "Ask a follow-up question… (max 250 characters)";

const renderModal = (props = {}) =>
  render(
    <MoreInfoChatModal
      show={true}
      onClose={mockOnClose}
      requestData={mockRequestData}
      initialResponse="Here are some resources for you."
      {...props}
    />,
  );

describe("MoreInfoChatModal", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
  });

  it("does not render when show is false", () => {
    const { container } = render(
      <MoreInfoChatModal
        show={false}
        onClose={mockOnClose}
        requestData={mockRequestData}
        initialResponse="Hello"
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("renders with initial response as first AI message", () => {
    renderModal();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.getByText("Here are some resources for you."),
    ).toBeInTheDocument();
    expect(screen.getByText("mockTranslate(AI_CHAT)")).toBeInTheDocument();
  });

  it("shows counter badge with initial value of 5", () => {
    renderModal();
    expect(screen.getByTitle("5 questions remaining")).toHaveTextContent("5");
  });

  it("renders a textarea for input", () => {
    renderModal();
    const textarea = screen.getByPlaceholderText(PLACEHOLDER);
    expect(textarea.tagName).toBe("TEXTAREA");
    expect(textarea).toHaveAttribute("maxLength", "250");
    expect(textarea).toHaveAttribute("rows", "3");
  });

  it("updates input text on change", () => {
    renderModal();
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "What documents?" } });
    expect(input.value).toBe("What documents?");
  });

  it("enforces 250 character limit", () => {
    renderModal();
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    const longText = "a".repeat(300);
    fireEvent.change(input, { target: { value: longText } });
    // onChange guard rejects values over 250
    expect(input.value).toBe("");
  });

  it("sends message and decrements counter on Send click", async () => {
    moreInformationChat.mockResolvedValue({
      body: { answer: "You need an ID." },
    });

    renderModal();
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "What documents do I need?" } });
    fireEvent.click(screen.getByText("Send"));

    expect(screen.getByText("What documents do I need?")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("You need an ID.")).toBeInTheDocument();
    });

    expect(screen.getByTitle("4 questions remaining")).toHaveTextContent("4");
  });

  it("sends message on Enter key", async () => {
    moreInformationChat.mockResolvedValue({
      body: { answer: "Reply via enter." },
    });

    renderModal();
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "Enter test" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: false });

    await waitFor(() => {
      expect(screen.getByText("Reply via enter.")).toBeInTheDocument();
    });
  });

  it("does not send on Shift+Enter", () => {
    renderModal();
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "No send" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });

    // Message should stay in textarea, not be sent to the API
    expect(moreInformationChat).not.toHaveBeenCalled();
    expect(input.value).toBe("No send");
  });

  it("does not send empty message", () => {
    renderModal();
    fireEvent.click(screen.getByText("Send"));
    expect(moreInformationChat).not.toHaveBeenCalled();
  });

  it("shows error message when API call fails", async () => {
    moreInformationChat.mockRejectedValue(new Error("Network error"));

    renderModal();
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "Will this fail?" } });
    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(
        screen.getByText("An error occurred. We can not fetch the answer."),
      ).toBeInTheDocument();
    });
    expect(screen.getByTitle("5 questions remaining")).toBeInTheDocument();
    expect(isCoolingDown(mockRequestData, viewer)).toBe(false);
  });

  it("shows an error message when the API returns no answer", async () => {
    moreInformationChat.mockResolvedValue({ body: {} });

    renderModal();
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "Any answer?" } });
    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(
        screen.getByText("An error occurred. We can not fetch the answer."),
      ).toBeInTheDocument();
    });
    expect(screen.getByTitle("5 questions remaining")).toBeInTheDocument();
    expect(isCoolingDown(mockRequestData, viewer)).toBe(false);
  });

  it("uses creatorId as user_id when present (All Requests)", async () => {
    moreInformationChat.mockResolvedValue({ body: { answer: "ok" } });

    render(
      <MoreInfoChatModal
        show={true}
        onClose={mockOnClose}
        requestData={{ ...mockRequestData, creatorId: "SID-CREATOR-999" }}
        initialResponse="Here are some resources for you."
      />,
    );
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "My question" } });
    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(moreInformationChat).toHaveBeenCalledWith(
        expect.objectContaining({ user_id: "SID-CREATOR-999" }),
      );
    });
  });

  it("disables input and shows message after 5 questions", async () => {
    moreInformationChat.mockResolvedValue({
      body: { answer: "Answer." },
    });

    renderModal();

    for (let i = 0; i < 5; i++) {
      const input = screen.getByPlaceholderText(/question/i);
      fireEvent.change(input, { target: { value: `Question ${i + 1}` } });

      await act(async () => {
        fireEvent.click(screen.getByText("Send"));
      });

      await waitFor(() => {
        expect(screen.getAllByText("Answer.").length).toBe(i + 1);
      });
    }

    expect(screen.getByTitle("0 questions remaining")).toHaveTextContent("0");
    expect(
      screen.getByPlaceholderText("No questions remaining"),
    ).toBeDisabled();
    expect(screen.getByText("No questions remaining.")).toBeInTheDocument();
    const end = loadAllowance(keyForViewer).expiresAt;
    expect(end).toBeGreaterThan(Date.now());
    expect(isCoolingDown(mockRequestData, viewer)).toBe(true);
    fireEvent.click(screen.getByLabelText("Close"));
    expect(loadAllowance(keyForViewer).expiresAt).toBe(end);
  });

  it("does not store cooldown when modal is closed without asking a question", () => {
    renderModal();
    fireEvent.click(screen.getByLabelText("Close"));
    const key = `moreInfoCooldown_${mockRequestData.requestId}`;
    expect(localStorage.getItem(key)).toBeNull();
    expect(mockOnClose).toHaveBeenCalled();
  });

  it("restores the balance after closing early and receiving a new first answer", async () => {
    moreInformationChat.mockResolvedValue({ body: { answer: "One" } });
    const { unmount } = renderModal();
    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), {
      target: { value: "First question" },
    });
    fireEvent.click(screen.getByText("Send"));
    expect(await screen.findByText("One")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Close"));
    expect(mockOnClose).toHaveBeenCalled();
    expect(isCoolingDown(mockRequestData, viewer)).toBe(false);
    unmount();

    const { rerender } = renderModal({ initialResponse: "" });
    expect(screen.getByTitle("4 questions remaining")).toBeInTheDocument();
    rerender(
      <MoreInfoChatModal
        show
        onClose={mockOnClose}
        requestData={mockRequestData}
        initialResponse="New first answer"
      />,
    );
    expect(screen.getByTitle("4 questions remaining")).toBeInTheDocument();
    expect(screen.getByText("New first answer")).toBeInTheDocument();
  });

  it("keeps busy replies out of the counter and the next prompt", async () => {
    moreInformationChat
      .mockResolvedValueOnce({ statusCode: 503, body: { code: "AI_BUSY" } })
      .mockResolvedValueOnce({ body: { answer: "Retry worked" } });
    renderModal();
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "Question" } });
    fireEvent.click(screen.getByText("Send"));
    expect(await screen.findByText(/AI is busy/)).toBeInTheDocument();
    expect(screen.getByTitle("5 questions remaining")).toBeInTheDocument();
    expect(input).toHaveValue("Question");
    fireEvent.click(screen.getByText("Send"));
    expect(await screen.findByText("Retry worked")).toBeInTheDocument();
    expect(screen.getByTitle("4 questions remaining")).toBeInTheDocument();
    expect(moreInformationChat.mock.calls[1][0].conversation_history).toEqual([
      { role: "assistant", content: "Here are some resources for you." },
      { role: "user", content: "Question" },
    ]);
  });

  it("ignores a late reply after the modal closes", async () => {
    let finish;
    moreInformationChat.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderModal();
    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), {
      target: { value: "Pending" },
    });
    fireEvent.click(screen.getByText("Send"));
    fireEvent.click(screen.getByLabelText("Close"));
    await act(async () => finish({ body: { answer: "Late" } }));
    expect(screen.queryByText("Late")).not.toBeInTheDocument();
    expect(loadAllowance(keyForViewer).remaining).toBe(5);
  });

  it("shows Thinking… spinner and disables input while initial response is loading", () => {
    render(
      <MoreInfoChatModal
        show={true}
        onClose={mockOnClose}
        requestData={mockRequestData}
        initialResponse=""
        isInitialLoading={true}
      />,
    );

    expect(screen.getByText("Thinking…")).toBeInTheDocument();
    const textarea = screen.getByPlaceholderText("Loading initial response…");
    expect(textarea).toBeDisabled();
    expect(screen.getByText("Send")).toBeDisabled();
  });

  it("hides spinner and renders assistant message once initialResponse arrives", () => {
    const { rerender } = render(
      <MoreInfoChatModal
        show={true}
        onClose={mockOnClose}
        requestData={mockRequestData}
        initialResponse=""
        isInitialLoading={true}
      />,
    );

    expect(screen.getByText("Thinking…")).toBeInTheDocument();
    expect(screen.queryByText("Here are some resources for you.")).toBeNull();

    rerender(
      <MoreInfoChatModal
        show={true}
        onClose={mockOnClose}
        requestData={mockRequestData}
        initialResponse="Here are some resources for you."
        isInitialLoading={false}
      />,
    );

    expect(screen.queryByText("Thinking…")).toBeNull();
    expect(
      screen.getByText("Here are some resources for you."),
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText(PLACEHOLDER)).not.toBeDisabled();
  });

  it("closes when Escape is pressed", () => {
    renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(mockOnClose).toHaveBeenCalled();
  });

  it("closes when the backdrop is clicked", () => {
    renderModal();
    // The dialog's parent is the backdrop overlay.
    const backdrop = screen.getByRole("dialog").parentElement;
    fireEvent.mouseDown(backdrop);
    expect(mockOnClose).toHaveBeenCalled();
  });

  it("does not close when the dialog panel itself is clicked", () => {
    renderModal();
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(mockOnClose).not.toHaveBeenCalled();
  });

  it("moves focus into the dialog on open", () => {
    renderModal();
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(
      true,
    );
  });

  it("restores focus to the trigger element after closing", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const { rerender } = renderModal();
    // Focus moved into the dialog on open.
    expect(document.activeElement).not.toBe(trigger);

    rerender(
      <MoreInfoChatModal
        show={false}
        onClose={mockOnClose}
        requestData={mockRequestData}
        initialResponse="Here are some resources for you."
      />,
    );

    expect(document.activeElement).toBe(trigger);
    document.body.removeChild(trigger);
  });

  it("traps Tab focus within the dialog", () => {
    renderModal();
    const dialog = screen.getByRole("dialog");
    const focusable = dialog.querySelectorAll(
      "a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled])",
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    // Tab from the last focusable wraps to the first.
    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    // Shift+Tab from the first focusable wraps to the last.
    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("calls moreInformationChat with user_id, req_id, and conversation_history", async () => {
    moreInformationChat.mockResolvedValue({
      body: { answer: "Response." },
    });

    renderModal();
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "My question" } });
    fireEvent.click(screen.getByText("Send"));

    await waitFor(() => {
      expect(moreInformationChat).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: mockRequestData.requesterId,
          req_id: mockRequestData.requestId,
          conversation_history: expect.arrayContaining([
            expect.objectContaining({ role: "assistant" }),
            expect.objectContaining({ role: "user", content: "My question" }),
          ]),
        }),
      );
    });
  });
});

describe("follow-up coordination", () => {
  beforeEach(() => {
    localStorage.clear();
    moreInformationChat.mockReset();
  });

  afterEach(() => {
    delete navigator.locks;
  });

  it("keeps the draft when another tab is sending and observes the other tab's cooldown", async () => {
    navigator.locks = { request: jest.fn((_key, _opts, cb) => cb(null)) };
    renderModal();
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "Keep this question" } });
    fireEvent.click(screen.getByText("Send"));
    expect(await screen.findByText(/another tab/)).toBeInTheDocument();
    expect(input).toHaveValue("Keep this question");
    expect(moreInformationChat).not.toHaveBeenCalled();
    expect(navigator.locks.request).toHaveBeenCalledWith(
      keyForViewer,
      { ifAvailable: true },
      expect.any(Function),
    );
    const state = JSON.stringify({
      remaining: 0,
      expiresAt: Date.now() + 1800000,
    });
    localStorage.setItem(keyForViewer, state);
    fireEvent(
      window,
      new StorageEvent("storage", { key: keyForViewer, newValue: state }),
    );
    expect(screen.getByTitle("0 questions remaining")).toBeInTheDocument();
    expect(input).toBeDisabled();
  });

  it("releases a pending lock when the modal closes, without charging a late answer", async () => {
    let done;
    let released = false;
    navigator.locks = {
      request: async (_key, _opts, cb) => {
        await cb({ name: keyForViewer });
        released = true;
      },
    };
    moreInformationChat.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          done = resolve;
        }),
    );
    renderModal();
    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), {
      target: { value: "Hold" },
    });
    fireEvent.click(screen.getByText("Send"));
    expect(released).toBe(false);
    await act(async () => fireEvent.click(screen.getByLabelText("Close")));
    expect(released).toBe(true);
    await act(async () => done({ body: { answer: "Too late" } }));
    expect(loadAllowance(keyForViewer).remaining).toBe(5);
  });

  it("does not start the cooldown for a failed fifth question", async () => {
    localStorage.setItem(
      keyForViewer,
      JSON.stringify({ remaining: 1, expiresAt: null }),
    );
    moreInformationChat
      .mockResolvedValueOnce({ body: { answer: "  " } })
      .mockResolvedValueOnce({ body: { answer: "Fifth reply" } });
    renderModal();
    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), {
      target: { value: "Fifth" },
    });
    fireEvent.click(screen.getByText("Send"));
    await screen.findByText(/can not fetch/);
    expect(loadAllowance(keyForViewer)).toEqual({
      remaining: 1,
      expiresAt: null,
    });
    fireEvent.click(screen.getByText("Send"));
    await screen.findByText("Fifth reply");
    expect(isCoolingDown(mockRequestData, viewer)).toBe(true);
  });
});
