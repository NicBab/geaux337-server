import { env } from "../config/env.js";

export type Notifications = {
  sms: (to: string, body: string) => Promise<boolean>;
  isLocalTestRecipient?: (to: string) => boolean;
  email: (
    to: string,
    subject: string,
    text: string,
    replyTo?: string,
  ) => Promise<boolean>;
};

async function delivered(url: string, options: RequestInit) {
  try {
    const response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(10000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function createNotifications(): Notifications {
  const isLocalTestRecipient = (to: string) =>
    Boolean(env.DEV_TEST_SMS_PHONE && to === env.DEV_TEST_SMS_PHONE);
  return {
    isLocalTestRecipient,
    sms: async (to, body) => {
      // Explicitly enabled only for a single reserved fictional number, in
      // local development with Clerk test credentials (validated at startup).
      // Never send real SMS or print messages for other recipients in this mode.
      if (env.DEV_TEST_SMS_PHONE) {
        if (!isLocalTestRecipient(to)) return false;
        console.info("[Geaux337 DEV SMS — fictional account only]", body);
        return true;
      }
      if (
        !env.TWILIO_ACCOUNT_SID ||
        !env.TWILIO_AUTH_TOKEN ||
        !env.TWILIO_MESSAGING_SERVICE_SID
      )
        return false;
      return delivered(
        `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization:
              "Basic " +
              Buffer.from(
                env.TWILIO_ACCOUNT_SID + ":" + env.TWILIO_AUTH_TOKEN,
              ).toString("base64"),
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            To: to,
            Body: body,
            MessagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID,
          }),
        },
      );
    },
    email: async (to, subject, text, replyTo) => {
      if (!env.RESEND_API_KEY || !env.EMAIL_FROM_ADDRESS) return false;
      return delivered("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.RESEND_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: `Geaux337 <${env.EMAIL_FROM_ADDRESS}>`,
          to: [to],
          subject,
          text,
          reply_to: replyTo ?? env.EMAIL_REPLY_TO,
        }),
      });
    },
  };
}
