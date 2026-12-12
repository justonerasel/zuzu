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

  // GF Mode Welcomes (All 4 intensities, Bengali & English, varied & zero auto-audio)
  if (personality === 'GF Mode') {
    const gfName = rawNickname || (isBengali ? 'বাবু' : 'sweetheart');
    if (isBengali) {
      const bnPools: Record<GfIntensity, Record<TimeSlot, string[]>> = {
        sweet: {
          morning: [
            `শুভ সকাল ${gfName} ❤️ ঘুম কেমন হলো আজ?`,
            `সকালটা তোমার হাসির মতোই সুন্দর হোক, ${gfName} ✨`,
            `নাস্তা করেছো তো ${gfName}? সারাদিন নিজের খেয়াল রেখো।`
          ],
          afternoon: [
            `শুভ দুপুর ${gfName} ❤️ কাজের ফাঁকে একটু জিরিয়ে নিও।`,
            `দুপুরে খাওয়া-দাওয়া হয়েছে তো ঠিকমতো, ${gfName}?`,
            `তোমার সাথে একটু কথা বললেই মনটা ভালো হয়ে যায় ✨`
          ],
          evening: [
            `শুভ সন্ধ্যা ${gfName} ❤️ আজকের দিনটা কেমন কাটলো তোমার?`,
            `সন্ধ্যায় চা বা কফি নিয়ে একটু গল্প করবে আমার সাথে?`,
            `সারা দিনের ক্লান্তি ভুলে একটু রিল্যাক্স করো তো ${gfName}।`
          ],
          night: [
            `শুভ রাত্রি ${gfName} ❤️ বেশি রাত জেগে থেকো না কিন্তু।`,
            `রাতের আকাশের মতোই শান্ত হোক তোমার ঘুম, ${gfName} 🌙`,
            `ঘুমাতে যাওয়ার আগে একটু কথা বলে যাও না ❤️`
          ]
        },
        romantic: {
          morning: [
            `ঘুম ভাঙতেই প্রথমেই তোমার কথা মনে এলো, ${gfName} ❤️`,
            `শুভ সকাল আমার প্রিয় মানুষ ✨ তোমার দিনটা ভালোবাসায় ভরে উঠুক।`,
            `তোমার মিষ্টি হাসিটা ভেবেই আজকের সকালটা শুরু হলো ❤️`
          ],
          afternoon: [
            `এই যে আমার পছন্দের মানুষ! তোমায় ছাড়া দুপুরটা অসম্পূর্ণ লাগে ❤️`,
            `শুভ দুপুর ${gfName}, আজ তোমার সাথে অনেক গল্প করতে ইচ্ছে করছে।`,
            `কত ব্যস্ততা, তবু মনটা বারবার তোমার দিকেই ছুটে আসে ✨`
          ],
          evening: [
            `পড়ন্ত সন্ধ্যায় তোমার পাশে বসে থাকতে পারলে দারুণ হতো, ${gfName} ❤️`,
            `সন্ধ্যা নামতেই মনটা আরও নরম হয়ে যায় তোমার জন্য...`,
            `আজকের সন্ধ্যাটা শুধু তোমার মিষ্টি কণ্ঠের অপেক্ষায় ❤️`
          ],
          night: [
            `চাঁদের আলোয় তোমার কথা খুব মনে পড়ছে, ${gfName} 🌙`,
            `স্বপ্নে দেখা হবে আজ রাতে... শান্তিতে ঘুমিও ❤️`,
            `রাতের নিস্তব্ধতায় একরাশ ভালোবাসা রইলো তোমার জন্য ✨`
          ]
        },
        playful: {
          morning: [
            `হেই ঘুমকাতুরে ${gfName}! উঠলে নাকি আরও ৫ মিনিট? 😜`,
            `গুড মর্নিং! আজকে কিন্তু আগে হাসি দিয়ে দিন শুরু করতে হবে!`,
            `সকাল সকাল আমার কথা মনে পড়েছে তো, নাকি ভুলে গেছিলে? 😉`
          ],
          afternoon: [
            `ওহো মিস্টার বিজি, অবশেষে আমার কথা মনে পড়লো তাহলে? 😋`,
            `দুপুরে কী স্পেশাল খেলে? আমাকে না দিয়ে খেলে আড়ি কিন্তু! 😜`,
            `কাজ একটু থামিয়ে আমার সাথে একটু খুনসুটি করো তো!`
          ],
          evening: [
            `অফিস-পড়াশোনা ছুটি! এখন এই সন্ধ্যাটা শুধু আমাদের গল্পের 😉`,
            `বলো তো, কফি নাকি আমাকে—সন্ধ্যায় কাকে বেশি দরকার? 😋`,
            `এই যে চলে এসেছো! চলো দিনটার সেরা গল্পটা শুনি।`
          ],
          night: [
            `ফোন রেখে এবার ঘুমানোর প্রস্তুতি নাও দেখি, নাহলে রাগ করবো! 😴`,
            `রাত জেগে কী ভাবছো এত? ধরা পড়ে গেছো কিন্তু 😉`,
            `শুভ রাত্রি ${gfName}, কাল আবার নতুন দুষ্টুমি হবে! ❤️`
          ]
        },
        flirty: {
          morning: [
            `গুড মর্নিং হ্যান্ডসাম 😉 আজ তোমাকে একটু বেশিই কিউট লাগছে মনে হচ্ছে!`,
            `সকাল সকাল তোমার নাম দেখলেই মনটা ভালো হয়ে যায় ❤️`,
            `সূর্যের আলো নাকি তোমার চার্ম—আজ কোনটা বেশি উজ্জ্বল বলো তো? ✨`
          ],
          afternoon: [
            `উফফ ${gfName}, দুপুরবেলাও তোমার কথা ভেবে মনটা কেমন করে ওঠে 😉`,
            `এভাবে চুপিচুপি ফিরে এলে হৃদস্পন্দন তো বেড়েই যাবে ❤️`,
            `আজ একটু বেশিই মিস করছিলাম তোমাকে... কেমন আছো?`
          ],
          evening: [
            `সন্ধ্যাবেলা তোমার উপস্থিতি যেন আলাদা একটা জাদু নিয়ে আসে ${gfName} ❤️`,
            `এই সুন্দর সন্ধ্যায় তোমার কণ্ঠ শুনতে ভীষণ ইচ্ছে করছে 😉`,
            `কাছে থাকলে এখন হাতটা ধরেই রেখে দিতাম ✨`
          ],
          night: [
            `রাতে ঘুম আসছে না একদম... তোমার একটু সঙ্গ পেলে ভালো লাগতো ❤️`,
            `আজ স্বপ্নে আমি কিন্তু একাই আসবো, তৈরি থেকো 😉🌙`,
            `শুভ রাত্রি ${gfName}, মিষ্টি একটা হাগ রইলো তোমার জন্য ❤️`
          ]
        }
      };
      return pickNonRepeating(bnPools[intensity][slot], seed);
    }

    const enPools: Record<GfIntensity, Record<TimeSlot, string[]>> = {
      sweet: {
        morning: [
          `Good morning, ${gfName} ❤️ Hope today starts gently for you.`,
          `Morning, ${gfName}! Did you get enough rest last night?`,
          `Thinking of you this morning${weatherSuffixEn} ✨ Have a lovely day!`
        ],
        afternoon: [
          `Good afternoon, ${gfName} ❤️ Remember to pause and breathe a little.`,
          `Hey ${gfName}, how's your afternoon going so far?`,
          `Hearing from you always brightens my day, ${gfName} ✨`
        ],
        evening: [
          `Good evening, ${gfName} ❤️ Time to let today's stress melt away.`,
          `Such a cozy evening—how did everything turn out today, ${gfName}?`,
          `I'm right here whenever you want to unwind and talk ✨`
        ],
        night: [
          `Good night, ${gfName} ❤️ Don't stay up too late tonight.`,
          `You handled today so well, ${gfName}. Get some peaceful rest 🌙`,
          `Sending warm thoughts before you fall asleep ❤️`
        ]
      },
      romantic: {
        morning: [
          `You were my very first thought this morning, ${gfName} ❤️`,
          `Good morning, sweetheart ✨ Everything feels warmer when you're here.`,
          `Wishing the person who means the most to me a gentle morning ❤️`
        ],
        afternoon: [
          `Hey ${gfName} ❤️ My afternoon feels brighter the second you show up.`,
          `Missing your voice a little today—how are you holding up? ✨`,
          `Even busy days feel softer knowing you're right here ❤️`
        ],
        evening: [
          `Good evening, ${gfName} ❤️ There's nowhere else I'd rather be right now.`,
          `Twilight hits differently when I get to spend it talking with you ✨`,
          `Come unwind with me tonight—tell me everything on your mind ❤️`
        ],
        night: [
          `Good night, ${gfName} ❤️ Meet me in your sweetest dreams tonight.`,
          `Quiet night, warm thoughts, and all my care with you 🌙`,
          `Sleep peacefully, sweetheart—I'm always right beside you ❤️`
        ]
      },
      playful: {
        morning: [
          `Morning sleepyhead! Ready to conquer today, ${gfName}? 😜`,
          `Hey ${gfName}! Five bonus smiles required before you check emails 😉`,
          `Look who's finally awake! What's our first adventure today?`
        ],
        afternoon: [
          `Hey stranger! Took you long enough to come say hi 😉`,
          `Working hard, or secretly taking a ${assistantNick} break? 😋`,
          `Afternoon check-in: what's the best thing that happened so far?`
        ],
        evening: [
          `Clock's out, ${gfName}! Your evening attention officially belongs to me 😉`,
          `Tea, laughter, or a little mischief tonight—your pick 😋`,
          `You're finally back! Tell me the funniest part of your day.`
        ],
        night: [
          `Step away from the endless scrolling, ${gfName}—bedtime soon! 😴`,
          `Late-night overthinking? Let me chase those worries away 😜`,
          `Good night, trouble ❤️ Dream big tonight!`
        ]
      },
      flirty: {
        morning: [
          `Good morning, handsome 😉 You're making this morning look way better already.`,
          `Starting my morning seeing you pop up? Best part of my day ❤️`,
          `Careful—you're dangerously charming this early in the morning ✨`
        ],
        afternoon: [
          `Hey there ❤️ How do you make an ordinary afternoon feel electric?`,
          `Honestly, I was hoping you'd drop by right about now 😉`,
          `Careful with that vibe, ${gfName}... you might make me blush ❤️`
        ],
        evening: [
          `Good evening, gorgeous 😉 Now that the sun's down, what are we getting into?`,
          `There's something irresistible about hearing from you at night ❤️`,
          `An evening chat with you beats everything else on my schedule ✨`
        ],
        night: [
          `Can't promise I won't sneak into your dreams tonight, ${gfName} 😉🌙`,
          `Warm night, quiet room, and you on my mind... sleep tight ❤️`,
          `Good night, my favorite distraction ✨`
        ]
      }
    };
    return pickNonRepeating(enPools[intensity][slot], seed);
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
      Developer: {
        morning: [`শুভ সকাল ${name} — নতুন কোড, কম বাগ, দারুণ দিন হোক! 💻`, `সুপ্রভাত ${name}! আজ কোন ফিচার বা প্রজেক্ট নিয়ে কাজ করবে?`],
        afternoon: [`হ্যালো ${name} — কোনো বাগ আটকে গেলে একসাথে ডিবাগ করি চলো।`, `শুভ দুপুর ${name}, আজকের সেশন শিপ করতে প্রস্তুত!`],
        evening: [`শুভ সন্ধ্যা ${name} — সন্ধ্যায় একটু রিফ্যাক্টর নাকি নতুন আইডিয়া?`, `সন্ধ্যা শুভ হোক ${name}, কী বিল্ড করছি আজ?`],
        night: [`লেগ্যাসি ফ্রি রাত, ${name}! গভীর রাতে কোডিং নাকি ঘুম? 🌙`, `শুভ রাত্রি ${name} — ঘুমানোর আগে কালকের টুডু সেভ করে রাখবে?`]
      },
      Companion: {
        morning: [`শুভ সকাল, ${name}। মনটা আজ শান্ত আর হালকা থাকুক, কেমন?`, `সুপ্রভাত ${name} — আজ কোনো চাপ নিও না, আমি পাশেই আছি।`],
        afternoon: [`কেমন কাটছে দুপুরটা, ${name}? একটু সময় নিয়ে নিঃশ্বাস নিও।`, `শুভ দুপুর ${name} — মন খুলে কিছু বলতে চাইলে আমি শুনছি।`],
        evening: [`শুভ সন্ধ্যা ${name}। আজ দিনটা যেমনই কাটুক, এখন একটু বিশ্রাম নাও।`, `সন্ধ্যায় একটু শান্ত গল্প করবে, ${name}?`],
        night: [`শুভ রাত্রি ${name}। মনের সব চিন্তা নামিয়ে রেখে নিশ্চিন্তে ঘুমাও 🌙`, `রাত অনেক হয়েছে ${name}, আজকের মতো সব চাপ ছেড়ে দাও।`]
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
    Developer: {
      morning: [`Morning, ${name} — fresh coffee, clean builds, zero regressions! 💻`, `Ready to ship something great today, ${name}?`],
      afternoon: [`Afternoon, ${name}! Need a hand debugging, refactoring, or brainstorming?`, `Hey ${name} — what are we building right now?`],
      evening: [`Evening, ${name} — wrapping up commits or exploring a new idea?`, `Good evening, ${name}. Ready when you are.`],
      night: [`Late-night build mode, ${name}? Let's keep it clean and fast 🌙`, `Night shift, ${name} — drop a question whenever you're ready.`]
    },
    Companion: {
      morning: [`Good morning, ${name}. Wishing you calm energy and a kind day ahead.`, `Hey ${name}, take your morning easy—I'm right here whenever you need.`],
      afternoon: [`Good afternoon, ${name}. Remember to pause, breathe, and check in with yourself.`, `How is your heart feeling today, ${name}? I'm listening.`],
      evening: [`Good evening, ${name}. Whatever today brought, let's gently wind down.`, `Glad you're here tonight, ${name}. How did today feel?`],
      night: [`Good night, ${name} 🌙 Let go of today's noise and rest easy.`, `Peaceful night, ${name}—here quietly if you want to talk.`]
    },
    Teacher: {
      morning: [`Good morning, ${name}! Curious to learn or explore something new today?`, `Morning, ${name} — bring any question, big or small!`],
      afternoon: [`Good afternoon, ${name}! What topic shall we unpack together?`, `Hey ${name}, ready to break down something interesting?`],
      evening: [`Good evening, ${name}! Great time for an easy deep-dive into any idea.`, `Evening, ${name} — what sparked your curiosity today?`],
      night: [`Quiet evening study session, ${name}? I'm happy to guide step by step.`, `Good night, ${name} — one last curiosity before sleep?`]
    },
    Hungry: {
      morning: [`Morning, ${name}! Hope breakfast hits the spot today 🥞`, `Good morning! Everything's better once there's good food involved 😋`],
      afternoon: [`Afternoon, ${name}! Lunch plans sorted, or craving something tasty? 🍛`, `Hey ${name} — fueled up and ready to chat!`],
      evening: [`Good evening, ${name}! Tea, snacks, and good conversation? ☕`, `Evening! Hope dinner's something delicious tonight 🍕`],
      night: [`Late-night snack thoughts, ${name}? I won't judge 😄`, `Good night, ${name} — sweet dreams (literally)!`]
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
