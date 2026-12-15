import { ReminderRecurrence } from '../types';
import { addReminderVerified } from './assistantStore';
import { generateGeminiJson } from './apiConfig';
import { detectVoiceActionIntent, VoiceActionIntentResult } from './intentDetector';

/** Requests that ask to CREATE a reminder (not to list, change or delete one). */
const CREATE_RE =
  /(মনে\s*(?:করি(?:য়ে|য়ে|য়া|য়া|ও)|করাবে|করে\s*দ|রাখ)|স্মরণ\s*করি|রিমাইন্ডার|রিমাইণ্ডার|অ্যালার্ম|এলার্ম|\bremind\s+(?:me|us)\b|\bset\s+(?:a\s+)?reminder\b|\bcreate\s+(?:a\s+)?reminder\b|\badd\s+(?:a\s+)?reminder\b|don'?t\s+let\s+me\s+forget|\bset\s+(?:an?\s+)?alarm\b)/i;
const MANAGE_RE =
  /(মুছ|ডিলিট|বাতিল|cancel|delete|remove|clear all|পরিবর্তন|change|update|reschedule|দেখাও|দেখি|show|list|কী কী|কি কি|what are|কয়টা|শেষ হয়েছে|completed|mark)/i;
const PROSE_EXCLUSION_RE =
  /(reminds?\s+me\s+of|reminds?\s+us\s+of|why\s+(?:does|did|do)\s+.*remind|write\s+(?:a|an|some)|explain\s+|essay|paragraph|translate|summarize|কবিতা|গল্প|ব্যাখ্যা)/i;

export function looksLikeReminderCreation(text: string): boolean {
  const clean = (text || '').trim();
  if (!clean || clean.length > 220) return false;
  if (PROSE_EXCLUSION_RE.test(clean)) return false;
  return CREATE_RE.test(clean) && !MANAGE_RE.test(clean);
}

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
function toEnDigits(s: string): string {
  return s.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function localIso(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function tzLabel(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `UTC${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

function whenLabel(ms: number, bn: boolean): string {
  const dt = new Date(ms);
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86400000);
  let day: string;
  if (dt.toDateString() === now.toDateString()) day = bn ? 'আজ' : 'today';
  else if (dt.toDateString() === tomorrow.toDateString()) day = bn ? 'আগামীকাল' : 'tomorrow';
  else day = dt.toLocaleDateString(bn ? 'bn-BD' : 'en-US', { weekday: 'long', day: 'numeric', month: 'long' });
  const time = dt.toLocaleTimeString(bn ? 'bn-BD' : 'en-US', { hour: 'numeric', minute: '2-digit' });
  return `${day} ${time}`;
}

function buildPrompt(text: string, now: Date): string {
  const weekday = now.toLocaleDateString('en-US', { weekday: 'long' });
  return `You extract ONE reminder from a spoken request written in Bengali, English or a mix of both.
Current local date and time: ${localIso(now)} (${weekday}), timezone ${tzLabel(now)}.
User request: "${text.replace(/"/g, "'")}"

Return ONLY a JSON object with these keys:
{"is_reminder": boolean, "title": string, "datetime": "YYYY-MM-DDTHH:mm" or null, "recurrence": "none"|"daily"|"weekly"|"weekday", "weekday": number 0-6 or null, "needs_time": boolean, "language": "bn"|"en"}

Rules:
- title: the short task only (for example "আম্মুকে কল করা", "call mom", "ফর্ম জমা দেওয়া"). Remove the time words and phrases like "remind me" or "মনে করিয়ে দিও". Keep the user's own language.
- In Bengali, "কাল" and "আগামীকাল" mean tomorrow (unless the sentence clearly says yesterday), "আজ" and "আজকে" mean today, "পরশু" means the day after tomorrow.
- Time of day: সকাল = morning (AM), দুপুর = noon to 3 PM, বিকেল = afternoon (PM), সন্ধ্যা = evening (PM), রাত = night (PM; 12 to 4 at night means after midnight).
- If a time of day is given without an hour (for example just "সকালে" or "in the evening"), use 08:00, 14:00, 18:00 or 21:00 for morning, afternoon, evening or night.
- Relative times such as "আধা ঘণ্টা পর", "১ ঘণ্টা পর", "in 20 minutes" must be calculated from the current time.
- Convert Bengali digits to normal digits.
- If no date is given and the time has already passed today, use the same time tomorrow.
- If there is no time or date information at all, set "needs_time" to true and "datetime" to null.
- If the request is not asking to create a reminder, set "is_reminder" to false.`;
}

/**
 * Smarter version of detectVoiceActionIntent: reminder creation is understood by Gemini
 * (Bengali, English, mixed, relative times). Everything else uses the normal detector.
 */
export async function detectVoiceActionIntentSmart(
  rawTranscript: string,
  apiKey?: string
): Promise<VoiceActionIntentResult> {
  const text = (rawTranscript || '').trim();
  if (!text) {
    return { hasActionIntent: false, intentType: 'none', spokenConfirmation: '' };
  }

  // Fast deterministic path first: avoid any network delay when classic parser resolves cleanly
  if (!looksLikeReminderCreation(text)) {
    return detectVoiceActionIntent(text);
  }

  const fastLocal = detectVoiceActionIntent(text);
  if (fastLocal.hasActionIntent && fastLocal.intentType === 'manage_reminder') {
    return fastLocal;
  }

  if (!apiKey) return fastLocal;

  try {
    const now = new Date();
    const out = await generateGeminiJson({ apiKey, prompt: buildPrompt(toEnDigits(text), now), timeoutMs: 2800 });
    if (!out || out.is_reminder !== true) return fastLocal;

    const bn = out.language === 'bn' || /[\u0980-\u09FF]/.test(text);
    const title = String(out.title || '').trim();
    if (!title) return fastLocal;

    const recurrence: ReminderRecurrence =
      out.recurrence === 'daily' || out.recurrence === 'weekly' || out.recurrence === 'weekday' ? out.recurrence : 'none';
    const weekday = typeof out.weekday === 'number' && out.weekday >= 0 && out.weekday <= 6 ? out.weekday : undefined;

    const when = out.datetime ? new Date(String(out.datetime)) : null;
    const validWhen = when && Number.isFinite(when.getTime()) ? when : null;

    if (out.needs_time === true || !validWhen) {
      return {
        hasActionIntent: true,
        intentType: 'clarify_reminder',
        reminderContent: title,
        pendingClarification: {
          taskText: title,
          reason: 'missing_time',
          recurrence,
          recurrenceWeekday: weekday,
          createdAt: Date.now()
        },
        spokenConfirmation: bn
          ? `"${title}" রিমাইন্ডারটি কখন সেট করব? সময় বা তারিখটা বলুন।`
          : `When should I remind you about "${title}"? Please tell me the time or date.`
      };
    }

    let triggerAtMs = validWhen.getTime();
    // a time that already passed (model slip): move to the next day
    if (triggerAtMs < Date.now() - 30000 && recurrence === 'none') {
      triggerAtMs += 86400000;
    }

    const saved = addReminderVerified({
      title,
      triggerAtMs,
      recurrence,
      recurrenceWeekday: weekday
    });
    if (!saved.success || !saved.reminder) {
      return {
        hasActionIntent: true,
        intentType: 'manage_reminder',
        spokenConfirmation: saved.error || (bn ? 'রিমাইন্ডার সেভ করা যায়নি।' : 'I could not save the reminder.')
      };
    }

    const label = whenLabel(saved.reminder.time, bn);
    return {
      hasActionIntent: true,
      intentType: 'manage_reminder',
      reminderContent: saved.reminder.title,
      spokenConfirmation: bn
        ? `ঠিক আছে! ${label}-এর জন্য রিমাইন্ডার সেট করে দিলাম: "${saved.reminder.title}"।`
        : `Done! I set a reminder for ${label}: "${saved.reminder.title}".`
    };
  } catch {
    return fastLocal;
  }
}
