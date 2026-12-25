import { PersonalityId, ReminderRecurrence, VoiceIdentity } from '../types';
import { getDefaultGeminiVoiceForIdentity, getGeminiVoiceByName } from '../constants/personalities';
import { getNativeZuzuPlugin } from './permission';
import {
  addNoteVerified,
  addReminderVerified,
  completeReminderByQuery,
  deleteNoteByIdOrQuery,
  deleteReminderByQuery,
  getNotesList,
  getRemindersList,
  parseNaturalReminderSchedule,
  searchNotesByQuery,
  updateNoteByIdOrQuery,
  updateReminderByQuery
} from './assistantStore';

export interface SwitchIntentResult {
  isSwitchCommand: boolean;
  targetIdentity?: VoiceIdentity;
  targetVoiceName?: string;
  detectedLanguage: 'en' | 'bn';
  confirmationSpoken: string;
  isAmbiguous?: boolean;
  ambiguousQuestion?: string;
}

export interface PersonalitySwitchIntentResult {
  isSwitchCommand: boolean;
  targetPersonality?: PersonalityId;
  detectedLanguage: 'en' | 'bn';
  confirmationSpoken: string;
}

export interface SleepStopIntentResult {
  isSleepCommand: boolean;
  detectedLanguage: 'en' | 'bn';
  confirmationSpoken: string;
}

export interface PendingReminderClarification {
  taskText: string;
  reason: 'missing_time' | 'ambiguous_ampm';
  ambiguityHour?: number;
  ambiguityMinute?: number;
  ambiguityDayOffset?: number;
  recurrence?: ReminderRecurrence;
  recurrenceWeekday?: number;
  createdAt: number;
}

export function detectSleepStopIntent(
  rawTranscript: string,
  assistantNickname = 'Zuzu'
): SleepStopIntentResult {
  if (!rawTranscript || typeof rawTranscript !== 'string') {
    return { isSleepCommand: false, detectedLanguage: 'en', confirmationSpoken: '' };
  }

  const trimmed = rawTranscript.trim();
  const isBengali = /[\u0980-\u09FF]/.test(trimmed);
  const lang: 'en' | 'bn' = isBengali ? 'bn' : 'en';
  const nick = (assistantNickname || 'Zuzu').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const sleepPatterns = [
    new RegExp(`^(?:ok(?:ay)?\\s+)?(?:bye|goodbye|good\\s+bye|see\\s+you|sleep|go\\s+to\\s+sleep)\\s+(?:${nick}|zuzu|stonic)[.!?\\s]*$`, 'i'),
    new RegExp(`^(?:${nick}|zuzu|stonic)[,\\s]+(?:bye|goodbye|sleep|go\\s+to\\s+sleep|stop\\s+listening|standby)[.!?\\s]*$`, 'i'),
    /^(?:stop\s+listening|go\s+to\s+sleep|enter\s+standby|that(?:'s|\s+is)\s+all\s+for\s+now)[.!?\\s]*$/i,
    /^(?:bye\s+bye|good\s*bye)[.!?\\s]*$/i,
    /^(?:বাই|গুড\s*বাই|বিদায়|বিদায়)\s*(?:জুজু)?[.!?।\s]*$/i,
    /^(?:ঘুমাও|শোনা\s*বন্ধ\s*করো|থামো)\s*(?:জুজু)?[.!?।\s]*$/i,
    /^(?:জুজু)\s*(?:ঘুমাও|বাই|থামো|শোনা\s*বন্ধ\s*করো)[.!?।\s]*$/i
  ];

  const matched = sleepPatterns.some(p => p.test(trimmed));
  if (!matched) {
    return { isSleepCommand: false, detectedLanguage: lang, confirmationSpoken: '' };
  }

  return {
    isSleepCommand: true,
    detectedLanguage: lang,
    confirmationSpoken: isBengali
      ? 'ঠিক আছে, আমি এখন স্ট্যান্ডবাইয়ে যাচ্ছি। ডাকলেই আবার সাড়া দেব।'
      : 'Alright, entering standby mode. Say "Wake up Zuzu" anytime you need me.'
  };
}

/**
 * Detects natural voice commands to switch Zuzu's own personality mode
 * as an authorized internal app settings action (no Accessibility permission required).
 */
export function detectPersonalitySwitchIntent(
  rawTranscript: string,
  currentPersonality: PersonalityId,
  userNickname = ''
): PersonalitySwitchIntentResult {
  if (!rawTranscript || typeof rawTranscript !== 'string') {
    return { isSwitchCommand: false, detectedLanguage: 'en', confirmationSpoken: '' };
  }

  const trimmed = rawTranscript.trim();
  const text = trimmed.toLowerCase();
  const isBengali = /[\u0980-\u09FF]/.test(trimmed);
  const detectedLang: 'en' | 'bn' = isBengali ? 'bn' : 'en';

  // Ignore explanatory questions like "what is girlfriend mode?" or "tell me about zen g mode"
  if (
    /^(?:what\s+is|what's|who\s+is|tell\s+me\s+about|explain|describe|how\s+does)\b/i.test(text) ||
    /(?:মোড|mode)\s*(?:কী|কি|কে|কেমন)/i.test(trimmed)
  ) {
    return { isSwitchCommand: false, detectedLanguage: detectedLang, confirmationSpoken: '' };
  }

  const hasSwitchVerbEn = /\b(?:switch|change|activate|enable|turn\s+on|set|use|go\s+to|be\s+in|enter|talk\s+in|speak\s+in|start)\b/i.test(text);
  const hasSwitchVerbBn = /(?:সুইচ|চেঞ্জ|পরিবর্তন|চালু|অন|অ্যাক্টিভেট|অ্যাকটিভেট|সেট|কথা\s*বলো|হয়ে\s*যাও|হয়ে\s*যাও|যাও|দাও|করো)/i.test(trimmed);
  const hasSwitchVerbBanglish = /\b(?:switch|change|activate|enable|on|set|koro|dao|jao|hoy|hoye|bolo|kotha)\b/i.test(text);
  const isActionRequest = hasSwitchVerbEn || hasSwitchVerbBn || hasSwitchVerbBanglish;

  if (!isActionRequest) {
    return { isSwitchCommand: false, detectedLanguage: detectedLang, confirmationSpoken: '' };
  }

  // Specific mode patterns (ordered so more specific modes match cleanly before Normal)
  const modeMatchers: Array<{ id: PersonalityId; patterns: RegExp[] }> = [
    {
      id: 'GF Mode',
      patterns: [
        /\b(?:girl\s*friend|gf)\s*(?:mode|personality|vibe)?\b/i,
        /(?:গার্ল\s*ফ্রেন্ড|জি\s*এফ|প্রেমিকা)\s*(?:মোড|পার্সোনালিটি|ভয়েস|ভয়েস)?/i
      ]
    },
    {
      id: 'Zen G',
      patterns: [
        /\b(?:zen[\s-]?g|gen[\s-]?z|zeng|genz)\s*(?:mode|personality|vibe)?\b/i,
        /(?:জেন\s*জি|জেনজি|তুই\s*তুকারি)\s*(?:মোড|পার্সোনালিটি)?/i
      ]
    },
    {
      id: 'Friendly',
      patterns: [
        /\bfriendly\s*(?:mode|personality|tone|vibe)?\b/i,
        /(?:ফ্রেন্ডলি|বন্ধুত্বপূর্ণ|বন্ধু)\s*(?:মোড|পার্সোনালিটি|টোন)/i
      ]
    },
    {
      id: 'Professional',
      patterns: [
        /\b(?:professional|formal|business|work|executive)\s*(?:mode|personality|tone|vibe)?\b/i,
        /(?:প্রফেশনাল|ফরমাল|অফিসিয়াল|অফিশিয়াল)\s*(?:মোড|পার্সোনালিটি|টোন)?/i
      ]
    },
    {
      id: 'Funny',
      patterns: [
        /\b(?:funny|humor|humour|comic|joke|comedy)\s*(?:mode|personality|tone|vibe)?\b/i,
        /(?:ফানি|মজার|হাসির)\s*(?:মোড|পার্সোনালিটি|টোন)/i
      ]
    },
    {
      id: 'Normal',
      patterns: [
        /\b(?:normal|default|standard|regular)\s*(?:mode|personality|tone|vibe)?\b/i,
        /(?:নরমাল|ডিফল্ট|সাধারণ)\s*(?:মোড|পার্সোনালিটি|টোন)?/i
      ]
    },
    {
      id: 'Custom',
      patterns: [
        /\bcustom\s*(?:mode|personality|tone|vibe)\b/i,
        /(?:কাস্টম)\s*(?:মোড|পার্সোনালিটি)/i
      ]
    }
  ];

  // Ensure the utterance actually targets a mode/personality (avoid firing on "set a friendly reminder")
  const explicitModeCue =
    /\b(?:mode|personality|vibe|tone)\b/i.test(text) ||
    /(?:মোড|পার্সোনালিটি|টোন|তুই\s*তুকারি)/i.test(trimmed) ||
    /\b(?:girl\s*friend|gf|zen[\s-]?g|gen[\s-]?z)\b/i.test(text) ||
    /(?:গার্ল\s*ফ্রেন্ড|জি\s*এফ|জেন\s*জি|জেনজি|প্রেমিকা)/i.test(trimmed);

  if (!explicitModeCue) {
    return { isSwitchCommand: false, detectedLanguage: detectedLang, confirmationSpoken: '' };
  }

  let matchedMode: PersonalityId | undefined;
  for (const matcher of modeMatchers) {
    if (matcher.patterns.some((p) => p.test(trimmed))) {
      matchedMode = matcher.id;
      break;
    }
  }

  if (!matchedMode) {
    return { isSwitchCommand: false, detectedLanguage: detectedLang, confirmationSpoken: '' };
  }

  const nick = (userNickname || '').trim();
  const bnName = nick ? ` ${nick}` : '';
  const enName = nick ? `, ${nick}` : '';

  const confirmations: Record<PersonalityId, { en: string; bn: string; alreadyEn: string; alreadyBn: string }> = {
    'GF Mode': {
      en: `Mmm, I'm in Girlfriend mode now${enName}. Tell me about your day—I'm all yours.`,
      bn: `আচ্ছা${bnName}, এখন আমি গার্লফ্রেন্ড মোডে আছি। বলো তো, আজ তোমার দিনটা কেমন যাচ্ছে?`,
      alreadyEn: `I'm already right here in Girlfriend mode with you${enName}.`,
      alreadyBn: `আমি তো ইতিমধ্যেই তোমার সাথে গার্লফ্রেন্ড মোডে আছি${bnName}।`
    },
    'Zen G': {
      en: `Ayy locked in! Zen G mode is live now—what's the tea, bro?`,
      bn: `ওকে ব্রো, Zen G মোড অন হয়ে গেছে! বল তোর কী লাগবে, আজ একদম আগুন হবে।`,
      alreadyEn: `Bro, I'm already in Zen G mode—we're vibing!`,
      alreadyBn: `আরে, আমি তো আগে থেকেই Zen G মোডেই আছি! বল তোর কী চাই?`
    },
    Friendly: {
      en: `Yay! Friendly mode is on now${enName}. How can I help make your day easier?`,
      bn: `দারুণ! এখন আমি ফ্রেন্ডলি মোডে চলে এসেছি${bnName}। বলুন, আজ কীভাবে সাহায্য করতে পারি?`,
      alreadyEn: `I'm already in Friendly mode${enName}! What should we chat about?`,
      alreadyBn: `আমি ইতিমধ্যেই ফ্রেন্ডলি মোডেই আছি${bnName}! কী নিয়ে কথা বলব?`
    },
    Professional: {
      en: `Professional mode is now active${enName}. How may I assist you?`,
      bn: `প্রফেশনাল মোড চালু করা হয়েছে${bnName}। কীভাবে আপনাকে সাহায্য করতে পারি?`,
      alreadyEn: `Professional mode is already active.`,
      alreadyBn: `আমি ইতিমধ্যেই প্রফেশনাল মোডে আছি।`
    },
    Funny: {
      en: `Boom, Funny mode activated! Warning: terrible puns ahead.`,
      bn: `ডান! ফানি মোড চালু হয়ে গেছে—এখন থেকে জোকসের বন্যা বইবে!`,
      alreadyEn: `Already in Funny mode—my comedy license is still warm!`,
      alreadyBn: `আরে আমি তো আগে থেকেই ফানি মোডেই আছি!`
    },
    Normal: {
      en: `Switched back to Normal mode${enName}. Clear, calm, and ready to help.`,
      bn: `নরমাল মোডে ফিরে এসেছি${bnName}। বলুন, এখন কীভাবে সাহায্য করব?`,
      alreadyEn: `I'm already in Normal mode.`,
      alreadyBn: `আমি ইতিমধ্যেই নরমাল মোডে আছি।`
    },
    Custom: {
      en: `Custom personality mode is now active${enName}.`,
      bn: `কাস্টম মোড চালু করা হয়েছে${bnName}।`,
      alreadyEn: `Custom personality mode is already active.`,
      alreadyBn: `কাস্টম মোড ইতিমধ্যেই চালু আছে।`
    }
  };

  const c = confirmations[matchedMode];
  const alreadyActive = currentPersonality === matchedMode;

  return {
    isSwitchCommand: true,
    targetPersonality: matchedMode,
    detectedLanguage: detectedLang,
    confirmationSpoken: alreadyActive
      ? detectedLang === 'bn' ? c.alreadyBn : c.alreadyEn
      : detectedLang === 'bn' ? c.bn : c.en
  };
}

export function detectVoiceSwitchIntent(
  rawTranscript: string,
  currentIdentity: VoiceIdentity,
  currentVoiceName?: string
): SwitchIntentResult {
  if (!rawTranscript || typeof rawTranscript !== 'string') {
    return {
      isSwitchCommand: false,
      detectedLanguage: 'en',
      confirmationSpoken: ''
    };
  }

  const text = rawTranscript.trim().toLowerCase();
  const isBengali = /[\u0980-\u09FF]/.test(rawTranscript);
  const detectedLang: 'en' | 'bn' = isBengali ? 'bn' : 'en';

  const isQuestionAboutIdentity =
    /(what is|who is|tell me about|explain)\s+(male|female)\s+(zuzu|stonic|voice)/i.test(text) ||
    /(মেল|ফিমেল)\s+(জুজু|স্টনিক|ভয়েস|ভয়েস)\s*(কী|কি|কে)/i.test(text);

  if (isQuestionAboutIdentity) {
    return {
      isSwitchCommand: false,
      detectedLanguage: detectedLang,
      confirmationSpoken: ''
    };
  }

  // Direct specific Gemini voice name switching (Aoede, Kore, Fenrir, Puck, Charon)
  const hasVoiceActionCue =
    /\b(?:switch|change|use|set|select|enable|activate|speak|talk|turn)\b/i.test(text) ||
    /(?:সুইচ|চেঞ্জ|পরিবর্তন|চালু|সেট|কণ্ঠে|ভয়েস|ভয়েস|ব্যবহার)/i.test(rawTranscript);
  if (hasVoiceActionCue) {
    const namedVoiceMatch = text.match(/\b(aoede|kore|fenrir|puck|charon)\b/i);
    if (namedVoiceMatch) {
      const matchedVoice = getGeminiVoiceByName(namedVoiceMatch[1]);
      if (matchedVoice) {
        const alreadySame = (currentVoiceName || '').toLowerCase() === matchedVoice.id.toLowerCase();
        return {
          isSwitchCommand: true,
          targetIdentity: matchedVoice.gender,
          targetVoiceName: matchedVoice.id,
          detectedLanguage: detectedLang,
          confirmationSpoken: alreadySame
            ? detectedLang === 'bn'
              ? `আমি ইতিমধ্যেই ${matchedVoice.name} (${matchedVoice.gender === 'female' ? 'ফিমেল' : 'মেল'}) ভয়েসে কথা বলছি।`
              : `I'm already speaking with the ${matchedVoice.name} ${matchedVoice.gender} voice.`
            : detectedLang === 'bn'
            ? `ঠিক আছে! এখন আমি ${matchedVoice.name} ${matchedVoice.gender === 'female' ? 'ফিমেল' : 'মেল'} ভয়েসে কথা বলছি।`
            : `Switching now. I'm speaking with the ${matchedVoice.name} ${matchedVoice.gender} voice.`
        };
      }
    }
  }

  const femalePatterns = [
    /\b(?:convert|switch|change|turn|set|use|make)\b.{0,24}\bfemale\b/i,
    /\bbe(?:come)?\s+(?:a\s+)?female\b/i,
    /\bfemale\s+(?:voice|zuzu|stonic)\b/i,
    /\bwoman(?:'s)?\s+voice\b/i,
    /\bgirl(?:'s)?\s+voice\b/i,
    /\bspeak\s+(?:in|with)\s+(?:a\s+)?female\b/i,
    /female\s*(?:zuzu|stonic|voice)?\s*(?:হয়ে|হয়ে|এ|তে)\s*(?:যাও|সুইচ|চেঞ্জ|করো|দাও)/i,
    /আমি চাই তুমি\s*female\s*(?:zuzu|stonic)?\s*(?:হয়ে|হয়ে)\s*যাও/i,
    /আমি চাই তুমি ফিমেল\s*(?:জুজু|স্টনিক)?\s*(?:হয়ে|হয়ে)\s*যাও/i,
    /ফিমেল\s*(?:জুজু|স্টনিক)?\s*(?:হয়ে|হয়ে)\s*যাও/i,
    /ফিমেল\s*ভয়েস/i,
    /ফিমেল\s*ভয়েস/i,
    /ফিমেল\s*কণ্ঠ/i,
    /মেয়ে\s*কণ্ঠ/i,
    /মেয়ে\s*কণ্ঠ/i,
    /মেয়ের\s*কণ্ঠে/i,
    /মেয়ের\s*কণ্ঠে/i,
    /ফিমেল\s*এ\s*সুইচ\s*করো/i,
    /ফিমেল\s*হও/i
  ];

  const malePatterns = [
    /\b(?:convert|switch|change|turn|set|use|make)\b.{0,24}\bmale\b/i,
    /\bbe(?:come)?\s+(?:a\s+)?male\b/i,
    /\bmale\s+(?:voice|zuzu|stonic)\b/i,
    /\bman(?:'s)?\s+voice\b/i,
    /\bboy(?:'s)?\s+voice\b/i,
    /\bspeak\s+(?:in|with)\s+(?:a\s+)?male\b/i,
    /male\s*(?:zuzu|stonic|voice)?\s*(?:হয়ে|হয়ে|এ|তে)\s*(?:যাও|সুইচ|চেঞ্জ|করো|দাও)/i,
    /আমি চাই তুমি\s*male\s*(?:zuzu|stonic)?\s*(?:হয়ে|হয়ে)\s*যাও/i,
    /আমি চাই তুমি মেল\s*(?:জুজু|স্টনিক)?\s*(?:হয়ে|হয়ে)\s*যাও/i,
    /মেল\s*(?:জুজু|স্টনিক)?\s*(?:হয়ে|হয়ে)\s*যাও/i,
    /মেল\s*ভয়েস/i,
    /মেল\s*ভয়েস/i,
    /মেল\s*কণ্ঠ/i,
    /ছেলে\s*কণ্ঠ/i,
    /ছেলের\s*কণ্ঠে/i,
    /মেল\s*এ\s*সুইচ\s*করো/i,
    /মেল\s*হও/i
  ];

  // Handle explicit "from X to Y" phrases cleanly instead of marking them ambiguous
  const explicitToFemale = /\bfrom\s+male\b.{0,20}\bto\s+female\b|\bmale\b.{0,24}\b(?:to|into)\s+female\b/i.test(text);
  const explicitToMale = /\bfrom\s+female\b.{0,20}\bto\s+male\b|\bfemale\b.{0,24}\b(?:to|into)\s+male\b/i.test(text);

  let wantsFemale = explicitToFemale || (!explicitToMale && femalePatterns.some(pattern => pattern.test(text)));
  let wantsMale = explicitToMale || (!explicitToFemale && malePatterns.some(pattern => pattern.test(text)));

  // Guard against accidental match inside personality phrases like "girlfriend mode"
  if (wantsFemale && /\b(?:girl\s*friend|gf)\s*mode\b/i.test(text) && !/\b(?:female|woman)\b/i.test(text)) {
    wantsFemale = false;
  }

  if (wantsFemale && wantsMale) {
    return {
      isSwitchCommand: false,
      isAmbiguous: true,
      detectedLanguage: detectedLang,
      confirmationSpoken: '',
      ambiguousQuestion:
        detectedLang === 'bn'
          ? 'আপনি কি মেল নাকি ফিমেল জুজুতে পরিবর্তন করতে চান? অনুগ্রহ করে স্পষ্ট করে বলুন।'
          : 'Did you want to switch to Male voice or Female voice? Please specify.'
    };
  }

  if (wantsFemale) {
    const defaultFemaleVoice = getDefaultGeminiVoiceForIdentity('female').id;
    if (currentIdentity === 'female') {
      return {
        isSwitchCommand: false,
        targetIdentity: 'female',
        detectedLanguage: detectedLang,
        confirmationSpoken:
          detectedLang === 'bn'
            ? 'আমি ইতিমধ্যেই ফিমেল ভয়েসে কথা বলছি।'
            : 'I am already using a female voice!'
      };
    }

    return {
      isSwitchCommand: true,
      targetIdentity: 'female',
      targetVoiceName: defaultFemaleVoice,
      detectedLanguage: detectedLang,
      confirmationSpoken:
        detectedLang === 'bn'
          ? 'অবশ্যই! আমি এখন ফিমেল ভয়েসে কথা বলছি। বলুন কীভাবে সাহায্য করতে পারি?'
          : 'Switching to female voice. I am now speaking with my female voice, ready to help you!'
    };
  }

  if (wantsMale) {
    const defaultMaleVoice = getDefaultGeminiVoiceForIdentity('male').id;
    if (currentIdentity === 'male') {
      return {
        isSwitchCommand: false,
        targetIdentity: 'male',
        detectedLanguage: detectedLang,
        confirmationSpoken:
          detectedLang === 'bn'
            ? 'আমি ইতিমধ্যেই মেল ভয়েসে কথা বলছি।'
            : 'I am already using a male voice!'
      };
    }

    return {
      isSwitchCommand: true,
      targetIdentity: 'male',
      targetVoiceName: defaultMaleVoice,
      detectedLanguage: detectedLang,
      confirmationSpoken:
        detectedLang === 'bn'
          ? 'অবশ্যই! আমি এখন মেল ভয়েসে কথা বলছি। বলুন কীভাবে সাহায্য করব?'
          : 'Switching to male voice. I am now speaking with my male voice, ready to assist you!'
    };
  }

  const isVagueSwitch = /(change your voice|switch voice|switch identity|change identity|ভয়েস পরিবর্তন করো|ভয়েস চেঞ্জ করো)/i.test(text);
  if (isVagueSwitch) {
    const nextTarget = currentIdentity === 'male' ? 'Female voice' : 'Male voice';
    const nextTargetBn = currentIdentity === 'male' ? 'ফিমেল ভয়েস' : 'মেল ভয়েস';
    return {
      isSwitchCommand: false,
      isAmbiguous: true,
      detectedLanguage: detectedLang,
      confirmationSpoken: '',
      ambiguousQuestion:
        detectedLang === 'bn'
          ? `আপনি কি ${nextTargetBn}-এ পরিবর্তন করতে চান? বলুন 'সুইচ টু ${nextTargetBn}'।`
          : `Would you like to switch to ${nextTarget}? You can say 'Switch to ${nextTarget}'.`
    };
  }

  return {
    isSwitchCommand: false,
    detectedLanguage: detectedLang,
    confirmationSpoken: ''
  };
}

export type VoiceActionIntentType =
  | 'open_app'
  | 'web_search'
  | 'youtube_play'
  | 'call_phone'
  | 'save_note'
  | 'manage_note'
  | 'manage_reminder'
  | 'clarify_reminder'
  | 'send_message'
  | 'none';

export interface VoiceActionIntentResult {
  hasActionIntent: boolean;
  intentType: VoiceActionIntentType;
  spokenConfirmation: string;
  appTarget?: string;
  appLaunchPayload?: {
    appName: string;
    packageName?: string;
    fallbackUrl?: string;
    specialAction?: string;
  };
  url?: string;
  noteContent?: string;
  reminderContent?: string;
  pendingClarification?: PendingReminderClarification;
  messageDraft?: { recipient: string; text: string; app: 'messenger' | 'whatsapp' | 'sms' };
  callDraft?: { recipientLabel: string; phoneNumber: string };
  youtubeDraft?: { query: string };
  requiresConfirmation?: boolean;
}

function triggerExternalUrl(url: string): void {
  const nativePlugin = getNativeZuzuPlugin();
  if (nativePlugin?.openExternalUrl) {
    nativePlugin.openExternalUrl({ url }).catch(() => {
      if (typeof window !== 'undefined') {
        try {
          window.open(url, '_blank');
        } catch {}
      }
    });
    return;
  }
  if (typeof window !== 'undefined') {
    try {
      window.open(url, '_blank');
    } catch {}
  }
}

export async function executeAppLaunchIntent(
  intent: VoiceActionIntentResult,
  isBengali: boolean
): Promise<{ executed: boolean; installed: boolean; message: string }> {
  const payload = intent.appLaunchPayload || {
    appName: intent.appTarget || 'App',
    fallbackUrl: intent.url || ''
  };
  const displayApp = payload.appName === 'main' ? 'Settings' : payload.appName;
  const nativePlugin = getNativeZuzuPlugin();

  if (!nativePlugin) {
    return {
      executed: false,
      installed: false,
      message: isBengali
        ? `অ্যাপ ওপেন ফিচারটি কেবল Zuzu Android অ্যাপের ভেতরে কাজ করে—এখান থেকে সরাসরি ${displayApp} চালু করা যাচ্ছে না।`
        : `App launching works inside the Zuzu Android app, so ${displayApp} cannot be launched directly from a web browser.`
    };
  }

  try {
    if (payload.specialAction === 'camera' && nativePlugin.openSystemCamera) {
      const res = await nativePlugin.openSystemCamera();
      if (res?.opened) {
        return {
          executed: true,
          installed: true,
          message: isBengali ? 'ঠিক আছে, ক্যামেরা ওপেন করা হয়েছে।' : 'Opening Camera for you right away.'
        };
      }
    }

    if (payload.specialAction === 'settings' && nativePlugin.openDeviceSettingsSection) {
      const res = await nativePlugin.openDeviceSettingsSection({ target: payload.appName.toLowerCase() });
      if (res?.opened) {
        return {
          executed: true,
          installed: true,
          message: isBengali ? `ঠিক আছে, ${displayApp} সেটিংস ওপেন করা হয়েছে।` : `Opening ${displayApp} settings.`
        };
      }
    }

    if (nativePlugin.launchApp) {
      const res = await nativePlugin.launchApp({
        appName: payload.appName,
        packageName: payload.packageName || '',
        fallbackUrl: payload.fallbackUrl || '',
        allowWebFallback: false
      });
      if (res?.launched) {
        const matched = String(res.matchedLabel || displayApp);
        return {
          executed: true,
          installed: true,
          message: isBengali ? `ঠিক আছে, ${matched} ওপেন করছি।` : `Opening ${matched} for you.`
        };
      }
      const installed = Boolean(res?.installed);
      const nativeReason = String(res?.reason || '').trim();
      if (installed) {
        return {
          executed: false,
          installed: true,
          message: isBengali
            ? `${displayApp} আপনার ফোনে ইনস্টল করা আছে, কিন্তু এখন ওপেন করা যায়নি${nativeReason ? `: ${nativeReason}` : '। অনুগ্রহ করে ডিভাইস পারমিশন বা অ্যাপ স্ট্যাটাস দেখুন।'}`
            : `${displayApp} is installed on your device, but Android blocked or failed launching it${nativeReason ? ` (${nativeReason})` : '.'}`
        };
      }
      return {
        executed: false,
        installed: false,
        message: isBengali
          ? `আপনার ফোনে ${displayApp} অ্যাপটি ইনস্টল করা নেই${nativeReason ? ` (${nativeReason})` : '।'}`
          : `${displayApp} is not installed on your device.`
      };
    }
  } catch (err: any) {
    return {
      executed: false,
      installed: false,
      message: isBengali
        ? `${displayApp} ওপেন করা যায়নি: ${String(err?.message || 'অ্যাপ চালু করতে সমস্যা হয়েছে')}`
        : `Could not open ${displayApp}: ${String(err?.message || 'Unable to launch app.')}`
    };
  }

  return {
    executed: false,
    installed: false,
    message: isBengali
      ? `${displayApp} ওপেন করা সম্ভব হয়নি।`
      : `Could not launch ${displayApp} on this device.`
  };
}

function formatReminderWhen(
  triggerAtMs: number,
  recurrence: ReminderRecurrence = 'none',
  isBengali = false,
  recurrenceWeekday?: number
): string {
  const dt = new Date(triggerAtMs);
  const now = new Date();
  const isToday = dt.toDateString() === now.toDateString();
  const tomorrow = new Date(now.getTime() + 86400000);
  const isTomorrow = dt.toDateString() === tomorrow.toDateString();
  const timePart = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  let datePart = '';
  if (isToday) {
    datePart = isBengali ? 'আজ' : 'today';
  } else if (isTomorrow) {
    datePart = isBengali ? 'আগামীকাল' : 'tomorrow';
  } else {
    datePart = dt.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  }

  const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const weekdayNamesBn = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];

  const recLabel =
    recurrence === 'daily'
      ? isBengali
        ? ' (প্রতিদিন)'
        : ' (repeating daily)'
      : recurrence === 'weekly'
      ? typeof recurrenceWeekday === 'number'
        ? isBengali
          ? ` (প্রতি ${weekdayNamesBn[recurrenceWeekday]})`
          : ` (every ${weekdayNames[recurrenceWeekday]})`
        : isBengali
        ? ' (প্রতি সপ্তাহে)'
        : ' (repeating weekly)'
      : recurrence === 'weekday'
      ? isBengali
        ? ' (প্রতি কর্মদিবসে)'
        : ' (every weekday)'
      : '';

  return `${datePart} at ${timePart}${recLabel}`;
}

/**
 * Resolves a follow-up clarification response for a pending reminder (e.g., "8 PM" or "tomorrow morning").
 */
export function resolvePendingReminderClarification(
  rawReply: string,
  pending: PendingReminderClarification
): VoiceActionIntentResult {
  const text = rawReply.trim();
  const lower = text.toLowerCase();
  const isBengali = /[\u0980-\u09FF]/.test(text);

  if (/^(cancel|never\s*mind|stop|skip|no|বাদ দাও|দরকার নেই|না)\b/i.test(lower)) {
    return {
      hasActionIntent: true,
      intentType: 'clarify_reminder',
      spokenConfirmation: isBengali
        ? 'ঠিক আছে, রিমাইন্ডার তৈরি বাতিল করা হলো।'
        : 'Okay, I cancelled creating that reminder.'
    };
  }

  if (pending.reason === 'ambiguous_ampm' && pending.ambiguityHour !== undefined) {
    const wantsPm = /\b(pm|p\.m\.|evening|night|tonight|afternoon)\b|রাত|সন্ধ্যা|বিকাল|বিকেল|দুপুর/i.test(lower);
    const wantsAm = /\b(am|a\.m\.|morning)\b|সকাল|ভোর/i.test(lower);

    if (wantsPm || wantsAm) {
      const now = new Date();
      let h24 = pending.ambiguityHour;
      if (wantsPm && h24 < 12) h24 += 12;
      if (wantsAm && h24 === 12) h24 = 0;

      const target = new Date(now.getTime());
      target.setSeconds(0, 0);
      target.setDate(target.getDate() + (pending.ambiguityDayOffset || 0));
      target.setHours(h24, pending.ambiguityMinute || 0, 0, 0);
      if ((pending.ambiguityDayOffset || 0) === 0 && target.getTime() <= now.getTime()) {
        target.setDate(target.getDate() + 1);
      }

      const saveRes = addReminderVerified({
        title: pending.taskText,
        triggerAtMs: target.getTime(),
        recurrence: pending.recurrence || 'none',
        recurrenceWeekday: pending.recurrenceWeekday
      });

      if (!saveRes.success || !saveRes.reminder) {
        return {
          hasActionIntent: true,
          intentType: 'manage_reminder',
          spokenConfirmation: saveRes.error || 'Failed to save reminder to local storage.'
        };
      }

      const whenLabel = formatReminderWhen(
        saveRes.reminder.time,
        saveRes.reminder.recurrence,
        isBengali,
        saveRes.reminder.recurrenceWeekday
      );
      return {
        hasActionIntent: true,
        intentType: 'manage_reminder',
        reminderContent: saveRes.reminder.title,
        spokenConfirmation: isBengali
          ? `নিশ্চিত করা হয়েছে! আমি ${whenLabel}-এর জন্য "${saveRes.reminder.title}" রিমাইন্ডার সেট করেছি।`
          : `Scheduled! Reminder set for ${whenLabel}: "${saveRes.reminder.title}".`
      };
    }
  }

  // Re-parse combined text (handles answers like "tomorrow at 9 AM" or "in 20 minutes" or "at 8 PM")
  const parsed = parseNaturalReminderSchedule(`${pending.taskText} ${text}`);
  if (parsed.needsClarification) {
    return {
      hasActionIntent: true,
      intentType: 'clarify_reminder',
      pendingClarification: {
        taskText: pending.taskText,
        reason: parsed.clarificationReason || 'missing_time',
        ambiguityHour: parsed.ambiguityHour,
        ambiguityMinute: parsed.ambiguityMinute,
        ambiguityDayOffset: parsed.ambiguityDayOffset,
        recurrence: parsed.recurrence,
        recurrenceWeekday: parsed.recurrenceWeekday,
        createdAt: Date.now()
      },
      spokenConfirmation:
        parsed.clarificationQuestion ||
        (isBengali ? 'দয়া করে নির্দিষ্ট সময় বা তারিখটি বলুন।' : 'Please tell me a specific time or date for this reminder.')
    };
  }

  const saveRes = addReminderVerified({
    title: pending.taskText,
    triggerAtMs: parsed.triggerAtMs!,
    recurrence: parsed.recurrence !== 'none' ? parsed.recurrence : pending.recurrence || 'none',
    recurrenceWeekday: parsed.recurrenceWeekday ?? pending.recurrenceWeekday
  });

  if (!saveRes.success || !saveRes.reminder) {
    return {
      hasActionIntent: true,
      intentType: 'manage_reminder',
      spokenConfirmation: saveRes.error || 'Could not verify reminder save in storage.'
    };
  }

  const whenLabel = formatReminderWhen(
    saveRes.reminder.time,
    saveRes.reminder.recurrence,
    isBengali,
    saveRes.reminder.recurrenceWeekday
  );
  return {
    hasActionIntent: true,
    intentType: 'manage_reminder',
    reminderContent: saveRes.reminder.title,
    spokenConfirmation: isBengali
      ? `ঠিক আছে! ${whenLabel}-এর জন্য "${saveRes.reminder.title}" রিমাইন্ডার সংরক্ষণ করা হয়েছে।`
      : `Got it! I have scheduled your reminder for ${whenLabel}: "${saveRes.reminder.title}".`
  };
}

/**
 * Natural language intent parser for device actions, Smart Notebook, Smart Reminders & Messaging.
 * Works consistently across Voice Mode and Text Chat Mode without hijacking live news/search questions.
 */
export function detectVoiceActionIntent(rawTranscript: string): VoiceActionIntentResult {
  if (!rawTranscript || typeof rawTranscript !== 'string') {
    return { hasActionIntent: false, intentType: 'none', spokenConfirmation: '' };
  }

  const text = rawTranscript
    .trim()
    .replace(/^(?:hey\s+|hi\s+)?(?:zuzu|জুজু)[,:\s]+/i, '')
    .trim();
  const lower = text.toLowerCase();
  const isBengali = /[\u0980-\u09FF]/.test(text);

  // =========================================================================
  // 0A. YouTube Search / Play Request (never claims ad-skipping)
  // =========================================================================
  const ytPlayMatch =
    text.match(/^(?:please\s+)?(?:open\s+youtube\s+(?:and\s+)?(?:play|search(?:\s+for)?|watch)|play|search(?:\s+for)?)\s+(.+?)\s+on\s+youtube\b[.!?]*$/i) ||
    text.match(/^(?:please\s+)?open\s+youtube\s+(?:and\s+)?(?:play|search(?:\s+for)?|watch)\s+(.+)[.!?]*$/i) ||
    text.match(/^(?:please\s+)?play\s+on\s+youtube\s*:?\s*(.+)[.!?]*$/i) ||
    (isBengali && text.match(/(?:ইউটিউবে|ইউটিউব\s*খুলে|youtube\s*এ)\s+(.+?)\s*(?:চালাও|প্লে\s*করো|সার্চ\s*করো|খুঁজো|দেখাও)/i));

  if (ytPlayMatch && ytPlayMatch[1]) {
    const query = ytPlayMatch[1].trim();
    if (query.length > 0 && !/^(something|anything|a\s*video|video|song|music|গান|ভিডিও)$/i.test(query)) {
      return {
        hasActionIntent: true,
        intentType: 'youtube_play',
        requiresConfirmation: true,
        youtubeDraft: { query },
        spokenConfirmation: isBengali
          ? `ইউটিউবে "${query}" সার্চ করে খুলতে নিচে Confirm চাপুন।`
          : `Ready to search and open "${query}" on YouTube. Tap Open YouTube below to continue.`
      };
    }
    return {
      hasActionIntent: true,
      intentType: 'youtube_play',
      spokenConfirmation: isBengali
        ? 'ইউটিউবে কোন গান বা ভিডিওটি সার্চ করে চালাব?'
        : 'What song or video would you like me to search for on YouTube?'
    };
  }

  // =========================================================================
  // 0B. Safe Phone Call Intent (explicit Dialer confirmation, NEVER blind auto-dial)
  // =========================================================================
  const callEnMatch = text.match(
    /^(?:please\s+)?(?:call|dial|phone\s+call|make\s+(?:a\s+)?(?:phone\s+)?call\s+to)\s+(.+)[.!?]*$/i
  );
  const callBnMatch = isBengali
    ? text.match(/^(.+?)(?:-কে|কে|\s+নম্বরে)?\s*(?:কল\s*দাও|কল\s*করো|ফোন\s*দাও|ফোন\s*করো)[.!?।]*$/i)
    : null;

  const rawCallTarget = (callEnMatch?.[1] || callBnMatch?.[1] || '').trim();
  if (rawCallTarget && !/^(me\s+back|you|back|him|her|it|আমাকে|তোমাকে)$/i.test(rawCallTarget)) {
    const normalizedDigits = rawCallTarget.replace(/[^\d+]/g, '');
    const hasPhoneDigits = /\d{4,}/.test(normalizedDigits);
    if (hasPhoneDigits) {
      const labelPart = rawCallTarget.replace(/[+\d\s\-()]{5,}/g, '').trim();
      const recipientLabel = labelPart || normalizedDigits;
      return {
        hasActionIntent: true,
        intentType: 'call_phone',
        requiresConfirmation: true,
        callDraft: {
          recipientLabel,
          phoneNumber: normalizedDigits
        },
        spokenConfirmation: isBengali
          ? `${recipientLabel} (${normalizedDigits}) নম্বরে কল করার আগে নিশ্চিত করুন—নিচে Confirm Call চাপলে ডায়ালার খুলবে।`
          : `Ready to open your dialer for ${recipientLabel} (${normalizedDigits}). Tap Confirm Call below to proceed.`
      };
    }
    return {
      hasActionIntent: true,
      intentType: 'call_phone',
      spokenConfirmation: isBengali
        ? `${rawCallTarget}-এর ফোন নম্বরটি বলুন, তাহলে আমি ডায়ালারে বসিয়ে দিতে পারব।`
        : `Please share the phone number for ${rawCallTarget} so I can prepare the dialer safely.`
    };
  }

  // =========================================================================
  // 1. Open App / Device Settings Intent (supports Facebook, YouTube & any installed app)
  // =========================================================================
  const cleanedOpenText = text
    .replace(/^(?:can\s+you\s+|could\s+you\s+|would\s+you\s+|will\s+you\s+|please\s+|just\s+|kindly\s+)+/i, '')
    .trim();
  const enOpenMatch = cleanedOpenText.match(
    /^(?:open|launch|start)\s+(?:up\s+)?(?:the\s+|my\s+)?(.+?)(?:\s+(?:app|for\s+me|on\s+my\s+phone|right\s+now|now|please))*[.!?]*$/i
  );
  const bnNounFirstOpenMatch = isBengali
    ? text.match(
        /^(?:দয়া করে\s+|একটু\s+|প্লিজ\s+|আমার\s+|ফোনের\s+)*(.+?)\s*(?:অ্যাপ(?:টি|টা)?\s*)?(?:ওপেন\s*(?:করে\s*দাও|করো|করুন|কর)|চালু\s*(?:করে\s*দাও|করো|করুন|কর)|খোলো|খুলো|খুলুন|খুলে\s*(?:দাও|দে))(?:\s*(?:তো|না|প্লিজ|ভাই))?[.!?।]*$/i
      )
    : null;
  const bnVerbFirstOpenMatch = isBengali
    ? text.match(
        /^(?:দয়া করে\s+|একটু\s+|প্লিজ\s+)*(?:ওপেন\s*(?:করে\s*দাও|করো|করুন|কর)|চালু\s*(?:করে\s*দাও|করো|করুন|কর)|খোলো|খুলো|খুলুন|খুলে\s*(?:দাও|দে))\s+(?:আমার\s+|ফোনের\s+)?(.+?)(?:\s*অ্যাপ(?:টি|টা)?)?(?:\s*(?:তো|না|প্লিজ|ভাই))?[.!?।]*$/i
      )
    : null;

  const openCandidate = (enOpenMatch?.[1] || bnNounFirstOpenMatch?.[1] || bnVerbFirstOpenMatch?.[1] || '')
    .replace(/^(?:my|the)\s+/i, '')
    .replace(/(?:\s+(?:app|for\s+me|on\s+my\s+phone|right\s+now|now|please|অ্যাপ(?:টি|টা)?))+$/i, '')
    .trim();
  const nonAppTargets =
    /^(?:a\s+chat|new\s+chat|chat|conversation|voice\s+mode|screen\s+share|a\s+link|this|that|it|the\s+door|the\s+window|my\s+eyes|your\s+eyes|google\s+(?:and|to)\s+search|browser\s+(?:and|to)\s+search|notes?|reminders?|history)$/i;

  if (openCandidate && openCandidate.length <= 45 && !nonAppTargets.test(openCandidate)) {
    const rawApp = openCandidate.toLowerCase();
    let appName = openCandidate;
    let packageName = '';
    let url = '';
    let special: string | undefined;

    if (/\bmessenger\b|fb\s+messenger|মেসেঞ্জার|ম্যাসেঞ্জার/i.test(rawApp)) {
      appName = 'Messenger';
      packageName = 'com.facebook.orca';
      url = 'https://www.messenger.com';
    } else if (/\b(?:facebook|fb)\b|ফেসবুক|ফেইসবুক/i.test(rawApp)) {
      appName = 'Facebook';
      packageName = 'com.facebook.katana';
      url = 'https://www.facebook.com';
    } else if (/\b(?:youtube|yt)\b|ইউটিউব/i.test(rawApp)) {
      appName = 'YouTube';
      packageName = 'com.google.android.youtube';
      url = 'https://www.youtube.com';
    } else if (/\b(?:whatsapp|wa)\b|হোয়াটসঅ্যাপ|হোয়াটসঅ্যাপ|হোয়াটস্যাপ|হোয়াটস্যাপ/i.test(rawApp)) {
      appName = 'WhatsApp';
      packageName = 'com.whatsapp';
      url = 'https://wa.me';
    } else if (/\b(?:instagram|insta|ig)\b|ইনস্টাগ্রাম|ইন্সটাগ্রাম/i.test(rawApp)) {
      appName = 'Instagram';
      packageName = 'com.instagram.android';
      url = 'https://www.instagram.com';
    } else if (/\b(?:telegram|tg)\b|টেলিগ্রাম/i.test(rawApp)) {
      appName = 'Telegram';
      packageName = 'org.telegram.messenger';
      url = 'https://t.me';
    } else if (rawApp.includes('gmail') || rawApp.includes('জিমেইল')) {
      appName = 'Gmail';
      packageName = 'com.google.android.gm';
      url = 'https://mail.google.com';
    } else if (rawApp.includes('chrome') || rawApp.includes('ক্রোম') || rawApp === 'browser') {
      appName = 'Chrome';
      packageName = 'com.android.chrome';
    } else if (rawApp.includes('camera') || rawApp.includes('ক্যামেরা')) {
      appName = 'Camera';
      special = 'camera';
    } else if (rawApp.includes('wifi') || rawApp.includes('wi-fi') || rawApp.includes('ওয়াইফাই')) {
      appName = 'WiFi';
      special = 'settings';
    } else if (rawApp.includes('bluetooth') || rawApp.includes('ব্লুটুথ')) {
      appName = 'Bluetooth';
      special = 'settings';
    } else if (rawApp === 'settings' || rawApp.includes('device settings') || rawApp.includes('সেটিংস')) {
      appName = 'main';
      special = 'settings';
    } else if (rawApp.includes('maps') || rawApp.includes('ম্যাপ')) {
      appName = 'Google Maps';
      packageName = 'com.google.android.apps.maps';
      url = 'https://maps.google.com';
    } else if (rawApp === 'phone' || rawApp === 'dialer') {
      appName = 'Phone';
      packageName = 'com.google.android.dialer';
      url = 'tel:';
    } else if (rawApp.includes('বিকাশ') || rawApp.includes('bkash')) {
      appName = 'bKash';
      packageName = 'com.bKash.customerapp';
    } else if (rawApp.includes('নগদ') || rawApp.includes('nagad')) {
      appName = 'Nagad';
      packageName = 'com.konasl.nagad';
    } else if (rawApp.includes('টিকটক') || rawApp.includes('tiktok')) {
      appName = 'TikTok';
      packageName = 'com.zhiliaoapp.musically';
    } else if (rawApp.includes('স্পটিফাই') || rawApp.includes('spotify')) {
      appName = 'Spotify';
      packageName = 'com.spotify.music';
    } else {
      const bnAppAliases: Array<[RegExp, string]> = [
        [/ক্যালকুলেটর/, 'Calculator'],
        [/গ্যালারি|ফটোজ/, 'Gallery'],
        [/প্লে স্টোর/, 'Play Store'],
        [/ক্লক|ঘড়ি/, 'Clock'],
        [/ক্যালেন্ডার/, 'Calendar'],
        [/ডিসকর্ড/, 'Discord'],
        [/নেটফ্লিক্স/, 'Netflix']
      ];
      let matchedBn = '';
      for (const [rx, enName] of bnAppAliases) {
        if (rx.test(rawApp)) {
          matchedBn = enName;
          break;
        }
      }
      appName = matchedBn || openCandidate.charAt(0).toUpperCase() + openCandidate.slice(1);
    }

    const displayApp = appName === 'main' ? 'Settings' : appName;
    const spoken = isBengali
      ? `${displayApp} ওপেন করার চেষ্টা করছি।`
      : `Checking ${displayApp} on your device...`;

    return {
      hasActionIntent: true,
      intentType: 'open_app',
      appTarget: displayApp,
      appLaunchPayload: {
        appName,
        packageName: packageName || undefined,
        fallbackUrl: url || undefined,
        specialAction: special
      },
      url,
      spokenConfirmation: spoken
    };
  }

  // =========================================================================
  // 2. Explicit External Google Browser Launch Only (never hijack live AI Search Grounding Q&A)
  // =========================================================================
  const explicitBrowserSearch =
    lower.match(/^(?:open\s+google\s+(?:and|to)\s+search(?:\s+for)?|open\s+browser\s+(?:and|to)\s+search(?:\s+for)?)\s+(.+)/i) ||
    (isBengali && text.match(/^(.+)\s*গুগল\s*ব্রাউজারে\s*খোলো$/i));

  if (explicitBrowserSearch && explicitBrowserSearch[1]) {
    const query = explicitBrowserSearch[1].trim();
    if (query.length > 1) {
      const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
      triggerExternalUrl(searchUrl);
      return {
        hasActionIntent: true,
        intentType: 'web_search',
        url: searchUrl,
        spokenConfirmation: isBengali
          ? `ব্রাউজারে গুগলে "${query}" খোলা হচ্ছে।`
          : `Opening Google in your browser for "${query}".`
      };
    }
  }

  // =========================================================================
  // 3. SMART NOTEBOOK FULL CRUD (Create, List, Search, Edit, Delete)
  // =========================================================================
  // 3A. Edit Note
  const editLastNoteMatch = text.match(
    /(?:edit|update|change)\s+(?:my\s+)?(?:last|latest|previous|recent)\s+note\s+(?:to|with|as|saying)\s+(.+)/i
  );
  const editQueryNoteMatch = text.match(
    /(?:edit|update|change)\s+(?:the\s+|my\s+)?note\s+(?:about|on|for)\s+(.+?)\s+(?:to|with|as)\s+(.+)/i
  );
  const editNoteBn = isBengali
    ? text.match(/(?:আমার\s*)?(?:শেষ|আগের)\s*নোট(?:টি|টা)?\s*(?:এডিট|পরিবর্তন|আপডেট)\s*(?:করে)?\s*(.+?)\s*(?:করো|লেখো|লিখো)$/i)
    : null;

  if (editLastNoteMatch && editLastNoteMatch[1]) {
    const res = updateNoteByIdOrQuery('', editLastNoteMatch[1], true);
    return {
      hasActionIntent: true,
      intentType: 'manage_note',
      noteContent: res.note?.text,
      spokenConfirmation: res.success && res.note
        ? `Updated your last note to: "${res.note.text}".`
        : res.error || 'Could not update your last note.'
    };
  }
  if (editQueryNoteMatch && editQueryNoteMatch[1] && editQueryNoteMatch[2]) {
    const res = updateNoteByIdOrQuery(editQueryNoteMatch[1], editQueryNoteMatch[2], false);
    return {
      hasActionIntent: true,
      intentType: 'manage_note',
      noteContent: res.note?.text,
      spokenConfirmation: res.success && res.note
        ? `Updated the note about "${editQueryNoteMatch[1]}" to: "${res.note.text}".`
        : res.error || 'Could not find a matching note to update.'
    };
  }
  if (editNoteBn && editNoteBn[1]) {
    const res = updateNoteByIdOrQuery('', editNoteBn[1], true);
    return {
      hasActionIntent: true,
      intentType: 'manage_note',
      noteContent: res.note?.text,
      spokenConfirmation: res.success && res.note
        ? `আপনার শেষ নোটটি আপডেট করা হয়েছে: "${res.note.text}"।`
        : res.error || 'নোটটি আপডেট করা যায়নি।'
    };
  }

  // 3B. Delete Note
  const deleteLastNoteMatch = /(?:delete|remove|clear)\s+(?:my\s+)?(?:last|latest|previous)\s+note\b/i.test(lower);
  const deleteNoteQueryMatch = text.match(
    /(?:delete|remove)\s+(?:the\s+|my\s+)?note(?:s)?\s+(?:about|on|for|containing)\s+(.+)/i
  );
  const deleteNoteBn = isBengali
    ? text.match(/(?:আমার\s*)?(.+?)\s*(?:সম্পর্কিত\s*|বিষয়ের\s*)?নোট(?:টি|টা)?\s*(?:ডিলিট|মুছে\s*ফেলো|বাদ\s*দাও)/i)
    : null;

  if (deleteLastNoteMatch) {
    const res = deleteNoteByIdOrQuery('', true);
    return {
      hasActionIntent: true,
      intentType: 'manage_note',
      spokenConfirmation: res.success && res.deletedNote
        ? isBengali
          ? `আপনার শেষ নোট "${res.deletedNote.text}" মুছে ফেলা হয়েছে।`
          : `Deleted your last note: "${res.deletedNote.text}".`
        : res.error || 'Your notebook is empty.'
    };
  }
  if (deleteNoteQueryMatch && deleteNoteQueryMatch[1]) {
    const res = deleteNoteByIdOrQuery(deleteNoteQueryMatch[1], false);
    return {
      hasActionIntent: true,
      intentType: 'manage_note',
      spokenConfirmation: res.success && res.deletedNote
        ? `Deleted the note: "${res.deletedNote.text}".`
        : res.error || `No note found matching "${deleteNoteQueryMatch[1]}".`
    };
  }
  if (deleteNoteBn && deleteNoteBn[1]) {
    const q = deleteNoteBn[1].replace(/^(?:শেষ|আগের)\s*/i, '').trim();
    const isLast = /শেষ|আগের/.test(deleteNoteBn[1]);
    const res = deleteNoteByIdOrQuery(q, isLast);
    return {
      hasActionIntent: true,
      intentType: 'manage_note',
      spokenConfirmation: res.success && res.deletedNote
        ? `নোট "${res.deletedNote.text}" মুছে ফেলা হয়েছে।`
        : 'মিল থাকা কোনো নোট পাওয়া যায়নি।'
    };
  }

  // 3C. Search / Show Notes
  const searchNoteMatch =
    text.match(/(?:find|search|show|list|get)\s+(?:all\s+)?(?:my\s+)?(.+?)(?:-|\s+)(?:related\s+)?notes\b/i) ||
    text.match(/(?:find|search|show|list|read)\s+(?:my\s+)?notes\s+(?:about|for|on|with|containing|related\s+to)\s+(.+)/i) ||
    (isBengali && text.match(/(.+?)\s*(?:সম্পর্কিত|বিষয়ের|নিয়ে)\s*নোট(?:গুলো|গুলা)?\s*(?:দেখাও|খুঁজে\s*দাও|বলো)/i));

  const showAllNotesMatch =
    /^(?:please\s+)?(?:show|list|read|open|what\s+are)\s+(?:all\s+)?(?:my\s+)?notes\b/i.test(lower) ||
    /^(?:আমার\s*)?নোট(?:গুলো|গুলা)?\s*(?:দেখাও|পড়ে\s*শোনাও|বলো)/i.test(text);

  if (searchNoteMatch && searchNoteMatch[1]) {
    const rawQuery = searchNoteMatch[1]
      .replace(/^(?:all|my|the|saved)\s+/i, '')
      .replace(/\s*-?related$/i, '')
      .trim();
    if (rawQuery && !/^(all|my|saved|any)$/i.test(rawQuery)) {
      const matches = searchNotesByQuery(rawQuery);
      if (matches.length === 0) {
        return {
          hasActionIntent: true,
          intentType: 'manage_note',
          spokenConfirmation: isBengali
            ? `"${rawQuery}" সম্পর্কিত কোনো নোট আপনার নোটবুকে পাওয়া যায়নি।`
            : `I checked your Notebook, but found no notes matching "${rawQuery}".`
        };
      }
      const listPreview = matches
        .slice(0, 5)
        .map((n, idx) => `${idx + 1}. ${n.text}`)
        .join('\n');
      return {
        hasActionIntent: true,
        intentType: 'manage_note',
        spokenConfirmation: isBengali
          ? `"${rawQuery}" সম্পর্কিত ${matches.length}টি নোট পাওয়া গেছে:\n${listPreview}`
          : `Found ${matches.length} note${matches.length > 1 ? 's' : ''} related to "${rawQuery}":\n${listPreview}`
      };
    }
  }

  if (showAllNotesMatch) {
    const notes = getNotesList();
    if (notes.length === 0) {
      return {
        hasActionIntent: true,
        intentType: 'manage_note',
        spokenConfirmation: isBengali
          ? 'আপনার নোটবুক এখন খালি আছে। নতুন নোট যোগ করতে বলুন "নোট করো..."।'
          : 'Your Notebook is currently empty. Say "Save a note..." anytime to add one.'
      };
    }
    const listPreview = notes
      .slice(0, 5)
      .map((n, idx) => `${idx + 1}. ${n.text}`)
      .join('\n');
    return {
      hasActionIntent: true,
      intentType: 'manage_note',
      spokenConfirmation: isBengali
        ? `আপনার মোট ${notes.length}টি নোট সংরক্ষিত আছে:\n${listPreview}`
        : `You have ${notes.length} saved note${notes.length > 1 ? 's' : ''}:\n${listPreview}`
    };
  }

  // 3D. Create Note
  const noteMatch =
    text.match(/^(?:please\s+)?(?:note\s+down|save\s+(?:a\s+)?note|write\s+down|take\s+(?:a\s+)?note|create\s+(?:a\s+)?note|add\s+(?:a\s+)?note)(?:\s+(?:that|this|for\s+me))?\s*:?\s*(.+)/i) ||
    (isBengali && text.match(/(?:নোট\s*করো|লিখে\s*রাখো|একটি\s*নোট\s*রাখো|নোট\s*সেভ\s*করো)\s*:?\s*(.+)/i));

  if (noteMatch && noteMatch[1]) {
    const noteText = noteMatch[1].trim();
    if (noteText) {
      const saveRes = addNoteVerified(noteText);
      if (!saveRes.success || !saveRes.note) {
        return {
          hasActionIntent: true,
          intentType: 'save_note',
          spokenConfirmation: saveRes.error || 'Failed to persist note to storage.'
        };
      }
      return {
        hasActionIntent: true,
        intentType: 'save_note',
        noteContent: saveRes.note.text,
        spokenConfirmation: isBengali
          ? `অবশ্যই, আমি আপনার নোটবুকে সংরক্ষণ করে রেখেছি: "${saveRes.note.text}"।`
          : `Saved to your Notebook: "${saveRes.note.text}".`
      };
    }
  }

  // =========================================================================
  // 4. SMART REMINDER FULL LIFECYCLE (List, Complete, Cancel, Edit, Create)
  // =========================================================================
  // 4A. List / Show Reminders
  const listRemindersMatch =
    /^(?:please\s+)?(?:show|list|read|check|what\s+are)\s+(?:all\s+)?(?:my\s+)?(?:upcoming\s+|pending\s+|active\s+)?reminders\b/i.test(lower) ||
    /^(?:আমার\s*)?রিমাইন্ডার(?:গুলো|গুলা)?\s*(?:দেখাও|বলো|কী\s*কী)/i.test(text);

  if (listRemindersMatch) {
    const pending = getRemindersList().filter(r => !r.completed);
    if (pending.length === 0) {
      return {
        hasActionIntent: true,
        intentType: 'manage_reminder',
        spokenConfirmation: isBengali
          ? 'আপনার কোনো আসন্ন রিমাইন্ডার নেই।'
          : 'You have no upcoming reminders right now.'
      };
    }
    const summary = pending
      .slice(0, 5)
      .map((r, i) => `${i + 1}. ${r.title} (${formatReminderWhen(r.time, r.recurrence || 'none', isBengali)})`)
      .join('\n');
    return {
      hasActionIntent: true,
      intentType: 'manage_reminder',
      spokenConfirmation: isBengali
        ? `আপনার ${pending.length}টি আসন্ন রিমাইন্ডার রয়েছে:\n${summary}`
        : `You have ${pending.length} upcoming reminder${pending.length > 1 ? 's' : ''}:\n${summary}`
    };
  }

  // 4B. Complete Reminder
  const completeReminderMatch =
    text.match(/(?:mark|set)\s+(?:my\s+|the\s+)?(.+?)\s+reminder\s+(?:as\s+)?(?:completed|done|finished)/i) ||
    text.match(/(?:complete|finish|check\s+off)\s+(?:my\s+|the\s+)?(?:(.+?)\s+)?reminder\b(?:\s+(?:for|about)\s+(.+))?/i) ||
    (isBengali && text.match(/(.+?)\s*রিমাইন্ডার(?:টি|টা)?\s*(?:কমপ্লিট|সম্পন্ন|শেষ)\s*(?:করো|মার্ক\s*করো)/i));

  if (completeReminderMatch) {
    const rawTarget = (completeReminderMatch[1] || completeReminderMatch[2] || '').trim();
    const isLatest = !rawTarget || /^(last|latest|previous|recent|শেষ|আগের)$/i.test(rawTarget);
    const res = completeReminderByQuery(isLatest ? '' : rawTarget, true);
    return {
      hasActionIntent: true,
      intentType: 'manage_reminder',
      spokenConfirmation: res.success && res.reminder
        ? isBengali
          ? `"${res.reminder.title}" রিমাইন্ডারটি সম্পন্ন হিসেবে চিহ্নিত করা হয়েছে।`
          : `Marked your "${res.reminder.title}" reminder as completed.`
        : res.error || 'Could not find a pending reminder to mark completed.'
    };
  }

  // 4C. Cancel / Delete Reminder
  const cancelReminderMatch =
    text.match(/(?:cancel|delete|remove)\s+(?:my\s+|the\s+)?(?:(previous|last|latest)\s+)?reminder(?:\s+(?:for|about|to)\s+(.+))?/i) ||
    text.match(/(?:cancel|delete|remove)\s+(?:my\s+|the\s+)?(.+?)\s+reminder\b/i) ||
    (isBengali && text.match(/(.+?)\s*রিমাইন্ডার(?:টি|টা)?\s*(?:বাতিল|ডিলিট|মুছে\s*ফেলো)/i));

  if (cancelReminderMatch) {
    const p1 = (cancelReminderMatch[1] || '').trim();
    const p2 = (cancelReminderMatch[2] || '').trim();
    const query = p2 || (/^(previous|last|latest|আগের|শেষ)$/i.test(p1) ? '' : p1);
    const res = deleteReminderByQuery(query, true);
    return {
      hasActionIntent: true,
      intentType: 'manage_reminder',
      spokenConfirmation: res.success && res.reminder
        ? isBengali
          ? `"${res.reminder.title}" রিমাইন্ডারটি বাতিল করা হয়েছে।`
          : `Cancelled and removed the reminder: "${res.reminder.title}".`
        : res.error || 'Could not find a reminder to cancel.'
    };
  }

  // 4D. Edit / Reschedule Reminder
  const editReminderMatch = text.match(
    /(?:edit|update|change|reschedule|move)\s+(?:my\s+|the\s+)?(.+?)\s+reminder\s+to\s+(.+)/i
  );
  if (editReminderMatch && editReminderMatch[1] && editReminderMatch[2]) {
    const query = /^(last|latest|previous)$/i.test(editReminderMatch[1].trim()) ? '' : editReminderMatch[1].trim();
    const newExpr = editReminderMatch[2].trim();
    const parsed = parseNaturalReminderSchedule(newExpr);
    if (!parsed.needsClarification && parsed.triggerAtMs) {
      const res = updateReminderByQuery(query, {
        time: parsed.triggerAtMs,
        recurrence: parsed.recurrence,
        recurrenceWeekday: parsed.recurrenceWeekday
      });
      return {
        hasActionIntent: true,
        intentType: 'manage_reminder',
        spokenConfirmation: res.success && res.reminder
          ? `Rescheduled "${res.reminder.title}" to ${formatReminderWhen(res.reminder.time, res.reminder.recurrence, isBengali, res.reminder.recurrenceWeekday)}.`
          : res.error || 'Could not find a matching reminder to reschedule.'
      };
    }
    const titleRes = updateReminderByQuery(query, { title: newExpr });
    return {
      hasActionIntent: true,
      intentType: 'manage_reminder',
      spokenConfirmation: titleRes.success && titleRes.reminder
        ? `Updated your reminder to: "${titleRes.reminder.title}".`
        : titleRes.error || 'Could not find a matching reminder to update.'
    };
  }

  // 4E. Create Reminder
  const reminderEnMatch = text.match(
    /^(?:please\s+)?(?:remind\s+me(?:\s+to|\s+that|\s+about)?|set\s+(?:a\s+)?reminder(?:\s+for|\s+to|\s+about)?|create\s+(?:a\s+)?reminder(?:\s+for|\s+to|\s+about)?|add\s+(?:a\s+)?reminder(?:\s+for|\s+to|\s+about)?)\s*:?\s*(.+)/i
  );
  const reminderBnMatched =
    isBengali &&
    /(?:মনে\s*করিয়ে\s*দিও|মনে\s*করিয়ে\s*দিও|মনে\s*করাও|রিমাইন্ডার\s*দাও|রিমাইন্ডার\s*সেট\s*করো)/i.test(text);

  if ((reminderEnMatch && reminderEnMatch[1]) || reminderBnMatched) {
    const rawReminderText = reminderEnMatch?.[1] ? reminderEnMatch[1].trim() : text;
    const parsed = parseNaturalReminderSchedule(rawReminderText);

    if (parsed.needsClarification) {
      return {
        hasActionIntent: true,
        intentType: 'clarify_reminder',
        pendingClarification: {
          taskText: parsed.pendingTaskText || parsed.cleanedTitle,
          reason: parsed.clarificationReason || 'missing_time',
          ambiguityHour: parsed.ambiguityHour,
          ambiguityMinute: parsed.ambiguityMinute,
          ambiguityDayOffset: parsed.ambiguityDayOffset,
          recurrence: parsed.recurrence,
          recurrenceWeekday: parsed.recurrenceWeekday,
          createdAt: Date.now()
        },
        spokenConfirmation:
          parsed.clarificationQuestion ||
          `What time or date should I set "${parsed.cleanedTitle}" for?`
      };
    }

    if (parsed.cleanedTitle && parsed.triggerAtMs) {
      const saveRes = addReminderVerified({
        title: parsed.cleanedTitle,
        triggerAtMs: parsed.triggerAtMs,
        recurrence: parsed.recurrence,
        recurrenceWeekday: parsed.recurrenceWeekday
      });

      if (!saveRes.success || !saveRes.reminder) {
        return {
          hasActionIntent: true,
          intentType: 'manage_reminder',
          spokenConfirmation: saveRes.error || 'Could not verify reminder persistence.'
        };
      }

      const whenLabel = formatReminderWhen(
        saveRes.reminder.time,
        saveRes.reminder.recurrence,
        isBengali,
        saveRes.reminder.recurrenceWeekday
      );
      return {
        hasActionIntent: true,
        intentType: 'manage_reminder',
        reminderContent: saveRes.reminder.title,
        spokenConfirmation: isBengali
          ? `ঠিক আছে, আমি ${whenLabel}-এর জন্য রিমাইন্ডার সেট করে দিলাম: "${saveRes.reminder.title}"।`
          : `Got it! I have scheduled a reminder for ${whenLabel}: "${saveRes.reminder.title}".`
      };
    }
  }

  // =========================================================================
  // 5. Send Message Intent with Interactive Confirmation
  // =========================================================================
  const msgMatch =
    text.match(
      /(?:send\s+(?:a\s+)?(?:(whatsapp|messenger|sms)\s+)?message\s+to|message|send\s+message\s+to|text|whatsapp)\s+([a-zA-Z0-9\u0980-\u09FF+\s]+?)\s+(?:on\s+(whatsapp|messenger|sms)\s+)?(?:saying|that|with\s+text|:)\s+(.+)/i
    ) ||
    (isBengali && text.match(/(.+?)(?:-কে|কে)\s*(?:(হোয়াটসঅ্যাপে|হোয়াটসঅ্যাপে|মেসেঞ্জারে|এসএমএস-এ)\s*)?(?:মেসেজ|বার্তা)\s*(?:পাঠাও|লিখো)\s*(?:যে|বলে|:)\s*(.+)/i));

  if (msgMatch) {
    const isEnShape = !isBengali || !/পাঠাও|লিখো/.test(text);
    const prefixApp = isEnShape ? (msgMatch[1] || '').toLowerCase() : (msgMatch[2] || '');
    const recipient = (isEnShape ? msgMatch[2] : msgMatch[1] || '').trim();
    const inlineApp = isEnShape ? (msgMatch[3] || '').toLowerCase() : '';
    const content = (isEnShape ? msgMatch[4] : msgMatch[3] || '').trim();
    if (recipient && content) {
      const appHint = `${prefixApp} ${inlineApp} ${lower}`;
      const app: 'messenger' | 'whatsapp' | 'sms' =
        /whatsapp|হোয়াটসঅ্যাপ|হোয়াটসঅ্যাপ/i.test(appHint)
          ? 'whatsapp'
          : /\bsms\b|এসএমএস|^text\s+/i.test(appHint)
          ? 'sms'
          : 'messenger';

      const messengerNotice =
        app === 'messenger'
          ? isBengali
            ? ' (মেটা মেসেঞ্জার সরাসরি অটো-সেন্ড অনুমোদন করে না, তাই ড্রাফটটি মেসেঞ্জারে ওপেন হবে।)'
            : ' (Note: Meta Messenger requires you to confirm Send inside Messenger.)'
          : '';

      return {
        hasActionIntent: true,
        intentType: 'send_message',
        requiresConfirmation: true,
        messageDraft: {
          recipient,
          text: content,
          app
        },
        spokenConfirmation: isBengali
          ? `আমি ${recipient}-কে "${content}" মেসেজটি পাঠাতে ড্রাফট প্রস্তুত করেছি।${messengerNotice}`
          : `I prepared a ${app} draft for ${recipient}: "${content}". Tap Confirm & Open below.${messengerNotice}`
      };
    }
  }

  return { hasActionIntent: false, intentType: 'none', spokenConfirmation: '' };
}
