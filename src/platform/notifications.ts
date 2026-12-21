import { env } from "../config/env.js";

export type Notifications = {
  sms: (to: string, body: string) => Promise<boolean>;
  email: (to: string, subject: string, text: string) => Promise<boolean>;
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
  return {
    sms: async (to, body) => {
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
    email: async (to, subject, text) => {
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
        }),
      });
    },
  };
}
