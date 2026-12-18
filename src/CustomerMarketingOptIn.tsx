import { useEffect, useState } from "react";
import {
    disableMarketingPush,
    enableMarketingPush,
    isMarketingPushEnabled,
} from "./lib/marketing-push";

export default function CustomerMarketingOptIn() {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    void isMarketingPushEnabled()
      .then((value) => {
        if (active) setEnabled(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function toggle() {
    setBusy(true);
    setMessage("");
    try {
      if (enabled) {
        await disableMarketingPush();
        setEnabled(false);
        setMessage("Daily updates turned off.");
      } else {
        await enableMarketingPush();
        setEnabled(true);
        setMessage("You are subscribed to daily WearWise updates.");
      }
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not update notifications.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="customer-marketing-optin"
      aria-label="Daily WearWise updates"
    >
      <div>
        <strong>Daily WearWise drops</strong>
        <small>
          Optional browser notifications, up to one a day. Turn them off
          anytime.
        </small>
        {message && <small role="status">{message}</small>}
      </div>
      <button
        type="button"
        className="custom-request-link"
        onClick={() => void toggle()}
        disabled={busy}
      >
        {busy
          ? "Updating…"
          : enabled
            ? "Turn off daily updates"
            : "Get daily updates"}
      </button>
    </section>
  );
}
