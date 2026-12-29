import PropTypes from "prop-types";
import { useState, useRef, useEffect } from "react";
import Markdown from "react-markdown";
import { IoMdInformationCircle } from "react-icons/io";
import { buildPayload, fetchChatReply } from "./chatReply";
import {
  allowanceKey,
  countReply,
  loadAllowance,
  withQuestionLock,
} from "./chatAllowance";
import i18n from "../../i18n/i18n";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

// TODO: replace stub with real API when endpoint is provided
async function translateText(text /*, targetLang */) {
  // return await translationService.translate(text, targetLang);
  return text; // passthrough until endpoint available
}

const counterColorClass = (remaining) => {
  if (remaining >= 3) return "bg-green-500";
  if (remaining === 2) return "bg-yellow-400";
  if (remaining === 1) return "bg-red-500";
  return "bg-gray-400";
};

const MoreInfoChatModal = ({
  show,
  onClose,
  requestData,
  initialResponse,
  initialFailed = false,
  onRetryInitial,
  isInitialLoading = false,
}) => {
  const [messages, setMessages] = useState([]);
  const [error, setError] = useState("");
  const pending = useRef(null);
  const [inputText, setInputText] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const chatEndRef = useRef(null);
  const modalRef = useRef(null);
  const previouslyFocusedRef = useRef(null);
  const { t } = useTranslation();
  const { user } = useSelector((state) => state.auth);

  const key = allowanceKey(requestData, user?.userDbId || user?.userId);
  const [allowance, setAllowance] = useState(() => loadAllowance(key));
  const { remaining, expiresAt } = allowance;

  // The first answer is free. Receiving it must not reset the balance.
  useEffect(() => {
    if (!show) return;
    setAllowance(loadAllowance(key));
    setIsLoading(false);
    setInputText("");
    const updateBalance = (event) => {
      if (key && (event.key === key || event.key === null)) {
        setAllowance(loadAllowance(key));
      }
    };
    window.addEventListener("storage", updateBalance);
    return () => {
      window.removeEventListener("storage", updateBalance);
      pending.current?.abort();
      pending.current = null;
    };
  }, [show, key]);

  useEffect(() => {
    if (!show) return;
    setError(initialFailed ? initialResponse : "");
    setMessages(
      initialResponse && !initialFailed
        ? [{ role: "assistant", content: initialResponse }]
        : [],
    );
  }, [show, key, initialResponse, initialFailed]);

  useEffect(() => {
    if (!show || !expiresAt) return;
    const timer = setTimeout(
      () => setAllowance(loadAllowance(key)),
      Math.max(0, expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [key, show, expiresAt]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, error, isLoading, isInitialLoading]);

  // Focus management: save the trigger, trap Tab inside the dialog, close on
  // Escape, and restore focus to the trigger when the modal closes.
  useEffect(() => {
    if (!show) return undefined;

    previouslyFocusedRef.current = document.activeElement;

    const modalNode = modalRef.current;

    const getFocusable = () =>
      modalNode
        ? Array.from(
            modalNode.querySelectorAll(
              'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          )
        : [];

    // Move initial focus into the dialog.
    const focusable = getFocusable();
    (focusable[0] || modalNode)?.focus();

    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleClose();
        return;
      }

      if (e.key !== "Tab") return;

      const items = getFocusable();
      if (items.length === 0) {
        e.preventDefault();
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || !modalNode?.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !modalNode?.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previouslyFocusedRef.current?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);

  if (!show) return null;

  const needsTranslation = i18n.language !== "en-US" && i18n.language !== "en";

  const handleSend = async () => {
    const trimmed = inputText.trim();
    if (!trimmed || !remaining || pending.current || isInitialLoading) return;
    const turn = new AbortController();
    pending.current = turn;
    setError("");
    setIsLoading(true);

    const send = async (available) => {
      if (turn.signal.aborted) return;
      const balance = key ? loadAllowance(key) : allowance;
      setAllowance(balance);
      if (!balance.remaining) return;
      if (!available) {
        setError(
          "A reply is pending in another tab. Try again when it finishes.",
        );
        return;
      }
      const nextMessages = [...messages, { role: "user", content: trimmed }];
      setMessages(nextMessages);
      setInputText("");
      const reply = await fetchChatReply({
        ...buildPayload(requestData, user?.userDbId),
        conversation_history: nextMessages,
      });
      if (pending.current !== turn) return;
      if (!reply.ok) {
        // Keep failed turns and UI error messages out of the next prompt.
        setMessages(messages);
        setInputText(trimmed);
        setError(reply.message);
        return;
      }

      let content = reply.message;
      if (needsTranslation) {
        try {
          content = (await translateText(content, i18n.language)) || content;
        } catch {
          // The original answer is still usable.
        }
      }
      if (pending.current !== turn) return;
      setMessages([...nextMessages, { role: "assistant", content }]);
      setAllowance(countReply(key, balance));
    };

    try {
      await withQuestionLock(key, turn.signal, send);
    } catch {
      if (pending.current === turn) {
        setMessages(messages);
        setInputText(trimmed);
        setError("Unable to send your question. Please try again.");
      }
    } finally {
      if (pending.current === turn) {
        pending.current = null;
        setIsLoading(false);
      }
    }
  };

  const handleClose = () => {
    pending.current?.abort();
    pending.current = null;
    onClose();
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div
      className="fixed inset-0 bg-gray-600 bg-opacity-50 flex justify-center items-center z-50 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="bg-white rounded-lg shadow-lg w-full max-w-2xl flex flex-col focus:outline-none"
        style={{ height: "80vh" }}
        role="dialog"
        aria-modal="true"
        aria-label={t("AI_CHAT")}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-800">
            {t("AI_CHAT")}
          </h2>
          <div className="flex items-center gap-3">
            <span
              className={`${counterColorClass(remaining)} text-white text-sm font-bold w-7 h-7 rounded-full flex items-center justify-center`}
              title={`${remaining} question${remaining !== 1 ? "s" : ""} remaining`}
            >
              {remaining}
            </span>
            <button
              onClick={handleClose}
              className="text-gray-500 hover:text-gray-700 text-xl font-bold leading-none"
              aria-label="Close"
            >
              &times;
            </button>
          </div>
        </div>

        {/* Chat area */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {messages.map((msg, idx) => (
            <div
              key={idx}
              className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[80%] px-4 py-2 rounded-2xl text-sm prose prose-sm ${
                  msg.role === "user"
                    ? "bg-blue-600 text-white rounded-br-none"
                    : "bg-gray-100 text-gray-800 rounded-bl-none"
                }`}
              >
                {msg.role === "assistant" ? (
                  <Markdown>{msg.content}</Markdown>
                ) : (
                  <span>{msg.content}</span>
                )}
              </div>
            </div>
          ))}

          {error && remaining > 0 && (
            <div className="text-sm text-red-700">
              <span role="alert">{error}</span>
              {initialFailed &&
                !messages.length &&
                !inputText &&
                onRetryInitial && (
                  <button
                    type="button"
                    className="ml-2 underline"
                    onClick={onRetryInitial}
                  >
                    Retry first answer
                  </button>
                )}
            </div>
          )}

          {(isInitialLoading || isLoading) && (
            <div
              className="flex justify-start"
              role="status"
              aria-live="polite"
            >
              <div className="bg-gray-100 text-gray-500 px-4 py-2 rounded-2xl rounded-bl-none text-sm italic flex items-center gap-2">
                <span
                  className="inline-block w-3 h-3 border-2 border-gray-400 border-t-transparent rounded-full animate-spin"
                  aria-hidden="true"
                />
                Thinking…
              </div>
            </div>
          )}

          {remaining === 0 && !isLoading && (
            <p className="text-center text-sm text-gray-400 mt-2">
              No questions remaining.
            </p>
          )}

          <div ref={chatEndRef} />
        </div>

        {/* Input area */}
        <div className="border-t border-gray-200 p-3 flex gap-2 items-end">
          <textarea
            value={inputText}
            onChange={(e) => {
              if (e.target.value.length <= 250) setInputText(e.target.value);
            }}
            onKeyDown={handleKeyDown}
            disabled={remaining === 0 || isLoading || isInitialLoading}
            rows={3}
            maxLength={250}
            placeholder={
              isInitialLoading
                ? "Loading initial response…"
                : remaining === 0
                  ? "No questions remaining"
                  : "Ask a follow-up question… (max 250 characters)"
            }
            className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-100 disabled:cursor-not-allowed resize-none"
          />
          <button
            onClick={handleSend}
            disabled={
              remaining === 0 ||
              isLoading ||
              isInitialLoading ||
              !inputText.trim()
            }
            className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition"
          >
            Send
          </button>
        </div>

        {/* AI disclaimer */}
        <div
          className="flex items-start gap-2 mx-3 mb-3 p-4 text-sm text-yellow-800 rounded-lg bg-yellow-50"
          role="alert"
        >
          <IoMdInformationCircle size={18} className="shrink-0 mt-0.5" />
          <span>
            Responses are AI-generated and may be inaccurate. Please verify
            important information.
          </span>
        </div>
      </div>
    </div>
  );
};

MoreInfoChatModal.propTypes = {
  show: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  requestData: PropTypes.object,
  initialResponse: PropTypes.string,
  initialFailed: PropTypes.bool,
  onRetryInitial: PropTypes.func,
  isInitialLoading: PropTypes.bool,
};

export default MoreInfoChatModal;
