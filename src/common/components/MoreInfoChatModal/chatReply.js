import { moreInformationChat } from "../../../services/requestServices";

export const buildPayload = (requestData, loggedInUserId) => ({
  user_id:
    requestData?.creatorId ||
    requestData?.creator_id ||
    requestData?.requesterId ||
    requestData?.requester_id ||
    requestData?.userId ||
    requestData?.user_id ||
    loggedInUserId,
  req_id: requestData?.requestId || requestData?.req_id || requestData?.id,
});

const failed = {
  ok: false,
  message: "An error occurred. We can not fetch the answer.",
};
const busy = {
  ok: false,
  message: "AI is busy. Please try again shortly.",
};

// The service returns response.data. A non-proxy API can return HTTP 200
// with an application failure inside the Lambda envelope.
export async function fetchChatReply(payload) {
  let result;
  try {
    result = await moreInformationChat(payload);
  } catch (error) {
    const { status, data } = error?.response ?? {};
    const code = data?.body?.code ?? data?.code;
    return status === 503 && code === "AI_BUSY" ? busy : failed;
  }

  const { body, statusCode } = result ?? {};
  if (statusCode === 503 && body?.code === "AI_BUSY") return busy;
  if (statusCode !== undefined && statusCode !== 200) return failed;
  if (body?.error || body?.code === "AI_BUSY") return failed;
  const answer = body?.answer;
  return typeof answer === "string" && answer.trim()
    ? { ok: true, message: answer }
    : failed;
}
