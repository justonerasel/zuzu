import { getNativeZuzuPlugin } from './permission';
import { VoiceActionIntentResult } from './intentDetector';

export type PendingPhoneAction =
  | {
      id: string;
      kind: 'call_phone';
      recipientLabel: string;
      phoneNumber: string;
      summaryText: string;
      isBengali: boolean;
      createdAt: number;
    }
  | {
      id: string;
      kind: 'send_message';
      app: 'whatsapp' | 'messenger' | 'sms';
      recipient: string;
      text: string;
      summaryText: string;
      limitationNote?: string;
      isBengali: boolean;
      createdAt: number;
    }
  | {
      id: string;
      kind: 'youtube_play';
      query: string;
      summaryText: string;
      isBengali: boolean;
      createdAt: number;
    };

export const MESSENGER_HONEST_LIMITATION_EN =
  'Meta Messenger does not allow third-party apps to silently auto-send messages. Confirm below to open your draft inside Messenger and tap Send there.';

export const MESSENGER_HONEST_LIMITATION_BN =
  'মেটা মেসেঞ্জার থার্ড-পার্টি অ্যাপকে সরাসরি অটো-সেন্ড করার অনুমতি দেয় না। নিচে Confirm চাপলে আপনার ড্রাফট মেসেঞ্জারে খুলে যাবে, সেখান থেকে Send চাপুন।';

export function buildPendingActionFromIntent(
  intent: VoiceActionIntentResult,
  isBengaliHint = false
): PendingPhoneAction | null {
  if (!intent?.hasActionIntent) return null;
  const isBn = isBengaliHint || /[\u0980-\u09FF]/.test(intent.spokenConfirmation || '');
  const id = `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  if (intent.intentType === 'call_phone' && intent.callDraft?.phoneNumber) {
    return {
      id,
      kind: 'call_phone',
      recipientLabel: intent.callDraft.recipientLabel || intent.callDraft.phoneNumber,
      phoneNumber: intent.callDraft.phoneNumber,
      summaryText: isBn
        ? `${intent.callDraft.recipientLabel || intent.callDraft.phoneNumber} নম্বরে কল করার ডায়ালার খুলুন`
        : `Open phone dialer for ${intent.callDraft.recipientLabel || intent.callDraft.phoneNumber}`,
      isBengali: isBn,
      createdAt: Date.now()
    };
  }

  if (intent.intentType === 'send_message' && intent.messageDraft) {
    const { app, recipient, text } = intent.messageDraft;
    return {
      id,
      kind: 'send_message',
      app,
      recipient,
      text,
      summaryText: `${app.toUpperCase()} → ${recipient}: "${text}"`,
      limitationNote:
        app === 'messenger'
          ? isBn
            ? MESSENGER_HONEST_LIMITATION_BN
            : MESSENGER_HONEST_LIMITATION_EN
          : undefined,
      isBengali: isBn,
      createdAt: Date.now()
    };
  }

  if (intent.intentType === 'youtube_play' && intent.youtubeDraft?.query) {
    return {
      id,
      kind: 'youtube_play',
      query: intent.youtubeDraft.query,
      summaryText: isBn
        ? `ইউটিউবে সার্চ ও প্লে: "${intent.youtubeDraft.query}"`
        : `Search & open YouTube: "${intent.youtubeDraft.query}"`,
      isBengali: isBn,
      createdAt: Date.now()
    };
  }

  return null;
}

export interface ExecutedActionOutcome {
  ok: boolean;
  message: string;
  platformLimitationNote?: string;
}

export async function executeConfirmedPhoneAction(
  action: PendingPhoneAction
): Promise<ExecutedActionOutcome> {
  const nativePlugin = getNativeZuzuPlugin();

  if (action.kind === 'call_phone') {
    const cleanPhone = action.phoneNumber.replace(/[^0-9+*#,;]/g, '');
    if (!cleanPhone) {
      return {
        ok: false,
        message: action.isBengali
          ? 'সঠিক ফোন নম্বর পাওয়া যায়নি।'
          : 'No valid phone number was provided.'
      };
    }

    if (nativePlugin?.dialPhoneNumber) {
      try {
        await nativePlugin.dialPhoneNumber({ phoneNumber: cleanPhone });
        return {
          ok: true,
          message: action.isBengali
            ? `ডায়ালারে ${cleanPhone} নম্বরটি খোলা হয়েছে। কল শুরু করতে ডায়াল বাটনে চাপুন।`
            : `Opened your phone dialer with ${cleanPhone}. Tap Call to place the call.`
        };
      } catch (err: any) {
        return {
          ok: false,
          message: err?.message || 'Unable to open phone dialer.'
        };
      }
    }

    if (typeof window !== 'undefined') {
      try {
        window.location.href = `tel:${encodeURIComponent(cleanPhone)}`;
        return {
          ok: true,
          message: action.isBengali
            ? `ডায়ালারে ${cleanPhone} খোলা হয়েছে।`
            : `Opened dialer for ${cleanPhone}.`
        };
      } catch {
        return { ok: false, message: 'Unable to open dialer in this browser.' };
      }
    }
    return { ok: false, message: 'Dialer unavailable.' };
  }

  if (action.kind === 'youtube_play') {
    const query = action.query.trim();
    if (!query) {
      return {
        ok: false,
        message: action.isBengali ? 'ইউটিউব সার্চের বিষয় লিখুন।' : 'Please provide a search query for YouTube.'
      };
    }

    if (nativePlugin?.openYouTubeSearch) {
      try {
        await nativePlugin.openYouTubeSearch({ query });
        return {
          ok: true,
          message: action.isBengali
            ? `ইউটিউবে "${query}" সার্চ খোলা হয়েছে।`
            : `Opened YouTube search for "${query}".`
        };
      } catch (err: any) {
        return { ok: false, message: err?.message || 'Unable to open YouTube.' };
      }
    }

    const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    if (typeof window !== 'undefined') {
      window.open(ytUrl, '_blank', 'noopener,noreferrer');
    }
    return {
      ok: true,
      message: action.isBengali
        ? `ইউটিউবে "${query}" সার্চ খোলা হয়েছে।`
        : `Opened YouTube search for "${query}".`
    };
  }

  // action.kind === 'send_message'
  if (nativePlugin?.openMessagingDraft) {
    try {
      const res = await nativePlugin.openMessagingDraft({
        app: action.app,
        recipient: action.recipient,
        text: action.text
      });
      const note =
        res?.platformLimitationNote ||
        (action.app === 'messenger'
          ? action.isBengali
            ? MESSENGER_HONEST_LIMITATION_BN
            : MESSENGER_HONEST_LIMITATION_EN
          : undefined);
      return {
        ok: true,
        platformLimitationNote: note,
        message: action.isBengali
          ? `${action.app.toUpperCase()} ড্রাফট খোলা হয়েছে। পাঠাতে অ্যাপের ভেতরে Send চাপুন।`
          : `Opened your ${action.app} draft for ${action.recipient}. Please confirm Send in the app.`
      };
    } catch (err: any) {
      return { ok: false, message: err?.message || 'Unable to open messaging app.' };
    }
  }

  // Web / non-native fallback
  if (typeof window !== 'undefined') {
    const digits = action.recipient.replace(/[^0-9]/g, '');
    if (action.app === 'whatsapp') {
      const url = digits
        ? `https://wa.me/${digits}?text=${encodeURIComponent(action.text)}`
        : `https://api.whatsapp.com/send?text=${encodeURIComponent(action.text)}`;
      window.open(url, '_blank', 'noopener,noreferrer');
      return {
        ok: true,
        message: `Opened WhatsApp draft for ${action.recipient}.`
      };
    }
    if (action.app === 'sms') {
      window.location.href = `sms:${encodeURIComponent(digits || action.recipient)}?body=${encodeURIComponent(action.text)}`;
      return {
        ok: true,
        message: `Opened SMS draft for ${action.recipient}.`
      };
    }
    window.open('https://www.messenger.com/', '_blank', 'noopener,noreferrer');
    return {
      ok: true,
      platformLimitationNote: action.isBengali ? MESSENGER_HONEST_LIMITATION_BN : MESSENGER_HONEST_LIMITATION_EN,
      message: `Opened Messenger. ${action.isBengali ? MESSENGER_HONEST_LIMITATION_BN : MESSENGER_HONEST_LIMITATION_EN}`
    };
  }

  return { ok: false, message: 'Messaging unavailable in this environment.' };
}
