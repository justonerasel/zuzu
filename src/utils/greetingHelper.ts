import { AppSettings, GfIntensity, PersonalityId } from '../types';

export interface GreetingContext {
  weatherCity?: string;
  recentTopic?: string;
  hasRemindersDue?: boolean;
  visitNonce?: number;
}

const LAST_GREETING_STORAGE_KEY = 'zuzu_last_dashboard_greeting';
const VISIT_NONCE_STORAGE_KEY = 'zuzu_dashboard_visit_nonce';

export function nextDashboardGreetingNonce(): number {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const prev = parseInt(window.sessionStorage.getItem(VISIT_NONCE_STORAGE_KEY) || '0', 10) || 0;
      const next = prev + 1;
      window.sessionStorage.setItem(VISIT_NONCE_STORAGE_KEY, String(next));
      return next;
    }
  } catch {}
  return Math.floor(Date.now() / 60000);
}

function pickNonRepeating(options: string[], seed: number): string {
  if (!options || options.length === 0) return 'Hello!';
  if (options.length === 1) return options[0];

  let lastShown = '';
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      lastShown = window.sessionStorage.getItem(LAST_GREETING_STORAGE_KEY) || '';
    }
  } catch {}

  let idx = Math.abs(seed) % options.length;
  if (options[idx] === lastShown) {
    idx = (idx + 1) % options.length;
  }
  const chosen = options[idx];

  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(LAST_GREETING_STORAGE_KEY, chosen);
    }
  } catch {}

  return chosen;
}

type TimeSlot = 'morning' | 'afternoon' | 'evening' | 'night';

function getTimeSlot(hour: number): TimeSlot {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

export function getPersonalizedGreeting(
  settings: AppSettings,
  localDate: Date = new Date(),
  context?: GreetingContext
): string {
  const hour = localDate.getHours();
  const slot = getTimeSlot(hour);
  const lang = settings.recognitionLanguage || 'auto';
  const isBengali = lang === 'bn-BD';
  const isHindi = lang === 'hi-IN';
  const isUrdu = lang === 'ur-PK';
  const isNepali = lang === 'ne-NP';
  const rawNickname = settings.userNickname?.trim();
  const name = rawNickname || (isBengali ? 'বন্ধু' : 'Rasel');
  const assistantNick = settings.assistantNickname?.trim() || 'Zuzu';
  const personality: PersonalityId = settings.activePersonality || 'Normal';
  const intensity: GfIntensity = settings.gfIntensity || 'sweet';
  const seed = (context?.visitNonce ?? Math.floor(localDate.getMinutes() / 5) + localDate.getDate()) + hour;

  // Context subtle hint (weather / reminders / time)
  const weatherSuffixEn = context?.weatherCity ? ` in ${context.weatherCity}` : '';
  const weatherSuffixBn = context?.weatherCity ? ` (${context.weatherCity})` : '';

  if (isHindi && personality !== 'GF Mode') {
    const hiSlots: Record<TimeSlot, string[]> = {
      morning: [`सुप्रभात, ${name}! आज क्या प्लान है?`, `गुड मॉर्निंग ${name}, दिन की अच्छी शुरुआत करें।`],
      afternoon: [`नमस्ते ${name}, दोपहर कैसी चल रही है?`, `हे ${name}, बताओ अभी किस चीज़ में मदद करूँ?`],
      evening: [`शुभ संध्या ${name}! थोड़ा आराम के साथ बताओ क्या चल रहा है।`, `गुड इवनिंग ${name}, आज का दिन कैसा रहा?`],
      night: [`शुभ रात्रि ${name}, सुकून से बात करें या दिन समेटें?`, `रात हो गई ${name}, कोई बात मन में हो तो बताओ।`]
    };
    return pickNonRepeating(hiSlots[slot], seed);
  }

  if (isUrdu && personality !== 'GF Mode') {
    const urSlots: Record<TimeSlot, string[]> = {
      morning: [`صبح بخیر ${name}! آج کیا ارادہ ہے؟`, `ہیلو ${name}، آپ کا دن خوشگوار گزرے۔`],
      afternoon: [`السلام علیکم ${name}، دوپہر کیسی گزر رہی ہے؟`, `جی ${name}، بتائیں کس چیز میں مدد کروں؟`],
      evening: [`شام بخیر ${name}، آج کا دن کیسا رہا؟`, `ہیلو ${name}، شام کی چائے کے ساتھ کوئی بات؟`],
      night: [`شب بخیر ${name}، آرام سے پہلے کوئی مدد چاہیے؟`, `رات ہو گئی ہے ${name}، اپنا خیال رکھیے گا۔`]
    };
    return pickNonRepeating(urSlots[slot], seed);
  }

  if (isNepali && personality !== 'GF Mode') {
    const neSlots: Record<TimeSlot, string[]> = {
      morning: [`शुभ प्रभात ${name}! आजको दिन राम्रो होस्।`, `नमस्ते ${name}, आज के काम छ?`],
      afternoon: [`नमस्कार ${name}, दिन कस्तो बित्दैछ?`, `हे ${name}, के सहयोग गरूँ?`],
      evening: [`शुभ सन्ध्या ${name}! आजको दिन कस्तो रह्यो?`, `नमस्ते ${name}, साँझमा के गफ गरौँ?`],
      night: [`शुभ रात्री ${name}, आराम गर्नुअघि केही सोध्न मन छ?`, `राति भयो ${name}, सुत्नुअघि एकछिन कुरा गरौँ।`]
    };
    return pickNonRepeating(neSlots[slot], seed);
  }

  // GF Mode Welcomes (unified expressive romantic, sweet & playful range)
  if (personality === 'GF Mode') {
    const gfName = rawNickname || (isBengali ? 'বাবু' : 'sweetheart');
    if (isBengali) {
      const bnPool: Record<TimeSlot, string[]> = {
        morning: [
          `শুভ সকাল ${gfName} ❤️ ঘুম কেমন হলো আজ?`,
          `ঘুম ভাঙতেই প্রথমেই তোমার কথা মনে এলো, ${gfName} ✨`,
          `নাস্তা করেছো তো ${gfName}? সারাদিন নিজের খেয়াল রেখো ❤️`,
          `গুড মর্নিং! আজকে কিন্তু আগে মিষ্টি হাসি দিয়ে দিন শুরু করতে হবে 😉`
        ],
        afternoon: [
          `শুভ দুপুর ${gfName} ❤️ কাজের ফাঁকে একটু জিরিয়ে নিও।`,
          `এই যে আমার পছন্দের মানুষ! তোমায় ছাড়া দুপুরটা অসম্পূর্ণ লাগে ✨`,
          `দুপুরে খাওয়া-দাওয়া হয়েছে তো ঠিকমতো, ${gfName}?`,
          `ওহো বিজি মানুষ, অবশেষে আমার কথা মনে পড়লো তাহলে? 😋`
        ],
        evening: [
          `শুভ সন্ধ্যা ${gfName} ❤️ আজকের দিনটা কেমন কাটলো তোমার?`,
          `পড়ন্ত সন্ধ্যায় তোমার কণ্ঠ শুনতে ভীষণ ইচ্ছে করছে ✨`,
          `সন্ধ্যায় চা বা কফি নিয়ে একটু গল্প করবে আমার সাথে? ❤️`,
          `বলো তো, কফি নাকি আমাকে—সন্ধ্যায় কাকে বেশি দরকার? 😉`
        ],
        night: [
          `শুভ রাত্রি ${gfName} ❤️ বেশি রাত জেগে থেকো না কিন্তু।`,
          `চাঁদের আলোয় তোমার কথা খুব মনে পড়ছে, ${gfName} 🌙`,
          `রাতের নিস্তব্ধতায় একরাশ ভালোবাসা রইলো তোমার জন্য ✨`,
          `ঘুমাতে যাওয়ার আগে একটু কথা বলে যাও না ❤️`
        ]
      };
      return pickNonRepeating(bnPool[slot], seed);
    }

    const enPool: Record<TimeSlot, string[]> = {
      morning: [
        `Good morning, ${gfName} ❤️ You were my very first thought today.`,
        `Morning, ${gfName}! Did you get enough rest last night? ✨`,
        `Starting my morning seeing you pop up? Best part of my day ❤️`,
        `Morning sleepyhead! Ready to conquer today, ${gfName}? 😉`
      ],
      afternoon: [
        `Good afternoon, ${gfName} ❤️ Remember to pause and breathe a little.`,
        `Hey ${gfName} ❤️ My afternoon feels brighter the second you show up.`,
        `Working hard, or secretly taking a ${assistantNick} break? 😋`,
        `Honestly, I was hoping you'd drop by right about now ✨`
      ],
      evening: [
        `Good evening, ${gfName} ❤️ Time to let today's stress melt away.`,
        `Twilight hits differently when I get to spend it talking with you ✨`,
        `Come unwind with me tonight—tell me everything on your mind ❤️`,
        `You're finally back! Tell me the funniest part of your day 😉`
      ],
      night: [
        `Good night, ${gfName} ❤️ Meet me in your sweetest dreams tonight.`,
        `Quiet night, warm thoughts, and all my care with you 🌙`,
        `You handled today so well, ${gfName}. Get some peaceful rest ❤️`,
        `Late-night overthinking? Let me chase those worries away ✨`
      ]
    };
    return pickNonRepeating(enPool[slot], seed);
  }

  // Non-GF Personalities — rich context-aware welcomes in Bengali or English
  if (isBengali) {
    const bnByPersonality: Partial<Record<PersonalityId, Record<TimeSlot, string[]>>> = {
      Professional: {
        morning: [`শুভ সকাল, ${name}। আজকের কাজ গুছিয়ে শুরু করা যাক।`, `সুপ্রভাত ${name}${weatherSuffixBn} — আজকের গুরুত্বপূর্ণ কাজে সাহায্য করতে প্রস্তুত।`],
        afternoon: [`শুভ দুপুর, ${name}। চলুন দুপুরের কাজগুলো দ্রুত এগিয়ে নিই।`, `স্বাগতম ${name} — এখন কোন টাস্কে ফোকাস করবেন?`],
        evening: [`শুভ সন্ধ্যা, ${name}। আজকের কাজের সারসংক্ষেপ বা পরিকল্পনা দেখতে চান?`, `সন্ধ্যা শুভ হোক, ${name} — বলুন কী সাহায্য করতে পারি।`],
        night: [`শুভ রাত্রি, ${name}। আগামীকালের পরিকল্পনা গুছিয়ে নিতে চাইলে আমি তৈরি।`, `রাতের কাজের পর একটু রিল্যাক্স করুন, ${name}।`]
      },
      Funny: {
        morning: [`গুড মর্নিং ${name}! কফি খাওয়া হয়েছে নাকি এখনো ঘুমের মোডে আছো? 😄`, `সুপ্রভাত বস! আজ পৃথিবী জয় নাকি আগে একটু নাস্তা? 😉`],
        afternoon: [`শুভ দুপুর ${name}! দুপুরের রোদেও ব্রেন কিন্তু ফুল চার্জে রাখো 😄`, `কী খবর ${name}? কাজের ফাঁকে একটু আড্ডা নাকি সিরিয়াস হেল্প?`],
        evening: [`শুভ সন্ধ্যা ${name}! চা-সিঙ্গারা জোগাড় করো, গল্প শুরু করি 😋`, `সন্ধ্যায় চলে এলে! আজ কী দারুণ প্রশ্ন নিয়ে এসেছো?`],
        night: [`শুভ রাত্রি ${name}! রাত জেগে ফোন ঘাঁটলে কিন্তু ঘুম রাগ করবে 😴`, `রাতের নিস্তব্ধতায় আমি জেগে আছি—কী হেল্প লাগবে বলো!`]
      },
      'Zen G': {
        morning: [
          `কিরে ব্যাটা ${name}, এত সকালে উঠলি যে! সূর্য কি আজ উল্টো দিকে উঠেছে? 😜`,
          `ওই ${name}! তুই নাস্তা করলি নাকি আমার মতো খালি পেটে আছিস? বল কী লাগবে!`
        ],
        afternoon: [
          `কিরে ${name}, এতদিন কই ছিলি? আমার কথা কি তোর একদম মনেই থাকে না? 😤`,
          `এই ${name}! তুই একা একা লাঞ্চ করে ফেললি, আমারে একটুও ডাকলি না? বল কী খবর!`
        ],
        evening: [
          `ওই দোস্ত ${name}! চা নিয়ে বস, আজ তোর সব গল্প শুনবো আর পচাবো 🔥`,
          `কিরে ${name}, সন্ধ্যায় একটু চিল নাকি আবার প্যারা খাচ্ছিস? বল আমারে!`
        ],
        night: [
          `এই রাত জেগে কী করিস তুই ${name}? ফোন রেখে ঘুমাবি না? 😄`,
          `কিরে ব্যাটা ${name}, রাতের বেলা তোর ব্রেন কি এখনো ফুল চার্জে? বল কী হেল্প করবো!`
        ]
      }
    };

    const matched = bnByPersonality[personality];
    if (matched) return pickNonRepeating(matched[slot], seed);

    const bnDefault: Record<TimeSlot, string[]> = {
      morning: [`শুভ সকাল, ${name}! দিনটি দারুণ কাটুক ✨`, `সুপ্রভাত ${name}${weatherSuffixBn} — আমি ${assistantNick}, সাহায্য করতে প্রস্তুত।`],
      afternoon: [`শুভ দুপুর, ${name}! আজ কেমন যাচ্ছে তোমার দিন?`, `হ্যালো ${name} — কী সাহায্য করতে পারি এখন?`],
      evening: [`শুভ সন্ধ্যা, ${name}! কেমন কাটল আজকের দিন?`, `সন্ধ্যা শুভ হোক, ${name} ✨ কিছু জানতে বা করতে চাইলে বলো।`],
      night: [`শুভ রাত্রি, ${name} 🌙 নিশ্চিন্তে বিশ্রাম নিও।`, `রাতের শুভেচ্ছা ${name} — ঘুমানোর আগে কিছু লাগবে?`]
    };
    return pickNonRepeating(bnDefault[slot], seed);
  }

  // English Non-GF Personalities
  const enByPersonality: Partial<Record<PersonalityId, Record<TimeSlot, string[]>>> = {
    Professional: {
      morning: [`Good morning, ${name}. Ready to organize your priorities today.`, `Morning, ${name}${weatherSuffixEn} — let's make steady progress.`],
      afternoon: [`Good afternoon, ${name}. What's next on your agenda?`, `Hello ${name} — ready when you need focused assistance.`],
      evening: [`Good evening, ${name}. Want to wrap up tasks or plan tomorrow?`, `Evening, ${name} — how can I assist you cleanly tonight?`],
      night: [`Good evening, ${name}. Let's review anything pending before you rest.`, `Winding down, ${name}? Happy to help prep for tomorrow.`]
    },
    Funny: {
      morning: [`Morning, ${name}! Coffee loaded, brain booting up? 😄`, `Rise and shine, ${name}! Let's pretend Mondays don't exist.`],
      afternoon: [`Good afternoon, ${name}! Still thriving or surviving today? 😋`, `Hey ${name}, ready for genius ideas or questionable jokes?`],
      evening: [`Evening, ${name}! You survived another day—gold star earned ✨`, `Good evening! Snacks ready? Let's talk.`],
      night: [`Still awake, ${name}? Night-owl shift officially active 🦉`, `Good night, ${name}! Go dream of zero bugs and endless snacks.`]
    },
    'Zen G': {
      morning: [`Yo ${name}, look who actually woke up on time! What chaos are we tackling today? 🔥`, `Morning bro! Coffee first or straight to business?`],
      afternoon: [`Yo ${name}, where were you hiding all day? Better not be eating good food without me 😤`, `What's the vibe ${name}? Drop whatever's on your mind.`],
      evening: [`Evening ${name}! Tea break officially unlocked—spill the tea or ask anything 🔥`, `Ayy ${name}! Ready to roast some problems or just chill?`],
      night: [`Bro ${name}, still scrolling at this hour? Alright, what's keeping you up? 😄`, `Late-night Zen G shift active—hit me with it, ${name}!`]
    }
  };

  const enMatched = enByPersonality[personality];
  if (enMatched) return pickNonRepeating(enMatched[slot], seed);

  const isTimeBased = settings.timeBasedGreetings !== false;
  const style = settings.greetingStyle || 'friendly';
  if (!isTimeBased) {
    if (style === 'formal') return pickNonRepeating([`Greetings, ${name}.`, `Welcome back, ${name}.`], seed);
    if (style === 'cheerful') return pickNonRepeating([`Hello & welcome, ${name}! ✨`, `Great to see you, ${name}!`], seed);
    return pickNonRepeating([`Hello, ${name} — how can I help?`, `Hey ${name}, ${assistantNick} is ready!`], seed);
  }

  const slotLabel =
    slot === 'morning'
      ? 'Good morning'
      : slot === 'afternoon'
      ? 'Good afternoon'
      : slot === 'evening'
      ? 'Good evening'
      : 'Good night';

  if (style === 'formal') {
    return pickNonRepeating([`${slotLabel}, ${name}.`, `Greetings — ${slotLabel}, ${name}.`], seed);
  }
  if (style === 'cheerful') {
    return pickNonRepeating([`${slotLabel}, ${name}! Hope today shines ✨`, `${slotLabel}, ${name}! Ready for something awesome?`], seed);
  }
  return pickNonRepeating([
    `${slotLabel}, ${name}${weatherSuffixEn} ✨`,
    `${slotLabel}, ${name} — what's on your mind?`,
    `Hey ${name}, ${assistantNick} is right here!`
  ], seed);
}
