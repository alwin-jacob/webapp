import PropTypes from "prop-types";
import { useRef, useState } from "react";
import { FaInfoCircle } from "react-icons/fa";
import { FaPeopleGroup } from "react-icons/fa6";
import { MdContactPhone } from "react-icons/md";
import { IoMdInformationCircle } from "react-icons/io";
import { useNavigate } from "react-router-dom";
import Modal from "../Modal/Modal";
import { useSelector } from "react-redux";
import { getEmergencyContactInfo } from "../../../services/requestServices";
import { isCoolingDown } from "../MoreInfoChatModal/chatAllowance";
import { buildPayload, fetchChatReply } from "../MoreInfoChatModal/chatReply";
import MoreInfoChatModal from "../MoreInfoChatModal/MoreInfoChatModal";

const RequestButton = ({
  link,
  text,
  isInfoRequest,
  customStyle,
  icon,
  requestData = {},
  navigationState,
  onClick,
}) => {
  const [showModal, setShowModal] = useState(false);
  const [showCooldownDialog, setShowCooldownDialog] = useState(false);
  const [responseContent, setResponseContent] = useState(null);
  const [initialReply, setInitialReply] = useState(null);
  const opening = useRef(0);
  const [isInitialLoading, setIsInitialLoading] = useState(false);
  const navigate = useNavigate();
  const { user } = useSelector((state) => state.auth);

  const handleClick = async () => {
    if (onClick) {
      onClick();
      return;
    }

    if (isInfoRequest) {
      try {
        if (text === "Emergency Contact") {
          const response = await getEmergencyContactInfo();
          const country = user.zoneinfo;
          const emergencyContact = response.body[country];
          setResponseContent(
            <div>
              <span>
                {country}: {emergencyContact}
              </span>
            </div>,
          );
          setShowModal(true);
          return;
        }

        // More Information flow — check cooldown first
        if (isCoolingDown(requestData, user?.userDbId || user?.userId)) {
          setShowCooldownDialog(true);
          return;
        }

        const current = ++opening.current;
        setInitialReply(null);
        setIsInitialLoading(true);
        setShowModal(true);
        const reply = await fetchChatReply({
          ...buildPayload(requestData, user?.userDbId),
          conversation_history: [],
        });
        // Closing and reopening can leave the previous request in flight.
        if (current !== opening.current) return;
        setInitialReply(reply);
        setIsInitialLoading(false);
      } catch (error) {
        console.error("Error fetching data:", error);
        setResponseContent(
          <p>An error occurred while fetching the information.</p>,
        );
        setShowModal(true);
      }
    } else {
      navigate(link, { state: navigationState ?? requestData });
    }
  };

  const handleChatClose = () => {
    opening.current += 1;
    setShowModal(false);
  };

  const getIcon = () => {
    switch (icon) {
      case "i-info":
        return <FaInfoCircle size={25} />;
      case "i-volunteer":
        return <FaPeopleGroup size={25} />;
      case "i-emergency":
        return <MdContactPhone size={25} />;
      default:
        return null;
    }
  };

  const isMoreInfo = isInfoRequest && text !== "Emergency Contact";
  const isEmergency = isInfoRequest && text === "Emergency Contact";

  return (
    <>
      <button
        onClick={handleClick}
        className={`${customStyle} h-12 flex items-center justify-center sm:justify-center lg:justify-start`}
      >
        <span>{getIcon()}</span>
        <span className="hidden lg:inline">{text}</span>
      </button>

      {/* Emergency contact / fallback modal */}
      {isEmergency && (
        <Modal show={showModal} onClose={() => setShowModal(false)}>
          {responseContent}
        </Modal>
      )}

      {/* Chat modal for More Information */}
      {isMoreInfo && (
        <MoreInfoChatModal
          show={showModal}
          onClose={handleChatClose}
          requestData={requestData}
          initialResponse={initialReply?.message ?? ""}
          initialFailed={initialReply?.ok === false}
          onRetryInitial={handleClick}
          isInitialLoading={isInitialLoading}
        />
      )}

      {/* Cooldown dialog */}
      <Modal
        show={showCooldownDialog}
        onClose={() => setShowCooldownDialog(false)}
      >
        <div
          className="flex items-start gap-2 p-4 text-sm text-yellow-800 rounded-lg bg-yellow-50"
          role="alert"
        >
          <IoMdInformationCircle size={22} className="shrink-0" />
          <span>
            You have reached the question limit. Please try again when the
            30-minute cooldown ends.
          </span>
        </div>
      </Modal>
    </>
  );
};

RequestButton.propTypes = {
  link: PropTypes.string,
  text: PropTypes.string,
  isInfoRequest: PropTypes.bool,
  customStyle: PropTypes.string,
  icon: PropTypes.string,
  requestData: PropTypes.object,
  navigationState: PropTypes.object,
  onClick: PropTypes.func,
};

export default RequestButton;
