import assert from 'node:assert/strict';

const store = new Map<string, string>();
const openedUrls: string[] = [];
const nativeActions: Array<{ method: string; payload: any }> = [];

const mockStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => {
    store.set(k, String(v));
  },
  removeItem: (k: string) => {
    store.delete(k);
  },
  clear: () => {
    store.clear();
  },
  key: (idx: number) => Array.from(store.keys())[idx] ?? null,
  get length() {
    return store.size;
  }
};

const mockWindow: Record<string, any> = {
  localStorage: mockStorage,
  open: (url: string) => {
    openedUrls.push(url);
    return null;
  },
  dispatchEvent: () => true,
  Capacitor: {
    isNativePlatform: () => true,
    Plugins: {
      ZuzuNative: {
        dialPhoneNumber: async (payload: any) => {
          nativeActions.push({ method: 'dialPhoneNumber', payload });
          return { opened: true, phoneNumber: payload.phoneNumber };
        },
        openYouTubeSearch: async (payload: any) => {
          nativeActions.push({ method: 'openYouTubeSearch', payload });
          return { opened: true, query: payload.query };
        },
        openMessagingDraft: async (payload: any) => {
          nativeActions.push({ method: 'openMessagingDraft', payload });
          return {
            opened: true,
            app: payload.app,
            platformLimitationNote:
              payload.app === 'messenger'
                ? 'Meta Messenger does not allow third-party apps to silently auto-send messages. Tap Send inside Messenger.'
                : ''
          };
        },
        launchApp: async (payload: any) => {
          nativeActions.push({ method: 'launchApp', payload });
          if (payload.appName === 'Facebook' || payload.appName === 'YouTube') {
            return { launched: true, installed: true, packageName: payload.packageName || 'com.example', matchedLabel: payload.appName };
          }
          if (payload.appName === 'BlockedTestApp') {
            return { launched: false, installed: true, packageName: 'com.blocked.test', reason: 'SecurityException: BAL blocked' };
          }
          return { launched: false, installed: false, reason: `${payload.appName} is not installed on this device.` };
        }
      }
    }
  }
};

(globalThis as any).window = mockWindow;
(globalThis as any).localStorage = mockStorage;
if (typeof (globalThis as any).CustomEvent === 'undefined') {
  (globalThis as any).CustomEvent = class MockCustomEvent {
    type: string;
    detail: any;
    constructor(type: string, init?: { detail?: any }) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
}

async function run() {
  const { GEMINI_TTS_CANDIDATES } = await import('../src/utils/apiConfig.ts');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    PROTECTED_VOICE_CONFIG,
    verifyProtectedVoiceProfileIntegrity
  } = await import('../src/constants/protectedVoiceProfile.ts');
  const { PERSONALITIES } = await import('../src/constants/personalities.ts');
  const { getAppSettings } = await import('../src/utils/storage.ts');
  const {
    parseEmotionTaggedResponse,
    stripSpeechControlArtifacts,
    validateVoiceTranscript,
    buildCrossModeContextHint,
    buildUnifiedSystemInstruction,
    resolveSupportedLanguageInfo
  } = await import('../src/utils/conversationEngine.ts');
  const { detectVoiceActionIntent, executeAppLaunchIntent } = await import('../src/utils/intentDetector.ts');
  const {
    buildPendingActionFromIntent,
    executeConfirmedPhoneAction,
    MESSENGER_HONEST_LIMITATION_EN
  } = await import('../src/utils/actionSystem.ts');
  const {
    beginVoiceTurnDiagnostics,
    markVoiceTurnStage,
    updateVoiceTurnMeta,
    getRecentVoiceDiagnostics,
    getPerformanceDiagnosticsReport,
    summarizeVoiceLatencyMs
  } = await import('../src/utils/voiceDiagnostics.ts');
  const {
    classifyGeminiError,
    computeExponentialBackoffMs,
    formatLocalizedGeminiError,
    trimConversationHistoryForTokenBudget
  } = await import('../src/utils/geminiQuota.ts');
  const { looksLikeReminderCreation } = await import('../src/utils/smartIntent.ts');
  const { drawSmartOrb, getOrbPalette, SMART_ORB_STYLE_IDS } = await import('../src/components/smartOrbRenderers.ts');

  let passed = 0;
  const check = async (label: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${label}`);
  };

  await check('Protected voice personality, models, voices & 11 emotion styles remain intact', () => {
    const report = verifyProtectedVoiceProfileIntegrity({ ttsCandidates: GEMINI_TTS_CANDIDATES });
    assert.equal(report.ok, true, `Protected voice drift: ${report.failures.join('; ')}`);
    assert.equal(PROTECTED_VOICE_CONFIG.primaryTtsModel, 'gemini-3.8-flash-tts');
    assert.equal(PROTECTED_VOICE_CONFIG.fallbackTtsModel, 'gemini-3.8-flash-lite-tts');
  });

  await check('Leaked bare & prefixed emotion tags stripped cleanly while preserving markdown links', () => {
    const p1 = parseEmotionTaggedResponse('[[EMOTION:romantic_flirty]] হ্যাঁ বলো জান, [Open BBC](https://bbc.com) দেখো!', false);
    assert.equal(p1.emotionStyle, 'romantic_flirty');
    assert.equal(p1.cleanText, 'হ্যাঁ বলো জান, [Open BBC](https://bbc.com) দেখো!');

    const p2 = parseEmotionTaggedResponse('[[playful_teasing]] আরে তুমি তো দারুণ দুষ্টু! [warm_caring]', false);
    assert.equal(p2.emotionStyle, 'playful_teasing');
    assert.equal(p2.cleanText, 'আরে তুমি তো দারুণ দুষ্টু!');

    const partialHold = parseEmotionTaggedResponse('[[playful_tea', true);
    assert.equal(partialHold.cleanText, '');

    assert.equal(
      stripSpeechControlArtifacts('(softly) Say this in a warm tone: কেমন আছো তুমি?'),
      'কেমন আছো তুমি?'
    );
  });

  await check('Voice transcript validator rejects noise/empty/garbage and accepts valid short EN/BN words', () => {
    assert.equal(validateVoiceTranscript('', 'auto').valid, false);
    assert.equal(validateVoiceTranscript('... --- !!', 'auto').valid, false);
    assert.equal(validateVoiceTranscript('ummm', 'auto').valid, false);
    assert.equal(validateVoiceTranscript('kkk', 'auto').valid, false);
    assert.equal(validateVoiceTranscript('a', 'en-US').valid, false);

    assert.equal(validateVoiceTranscript('hi', 'en-US').valid, true);
    assert.equal(validateVoiceTranscript('ok', 'en-US').valid, true);
    assert.equal(validateVoiceTranscript('হ্যাঁ', 'bn-BD').valid, true);
    assert.equal(validateVoiceTranscript('কী করছো জুজু?', 'bn-BD').valid, true);
  });

  await check('Cross-mode context hint bridges text chat and voice sessions without merging storage arrays', () => {
    mockStorage.clear();
    mockStorage.setItem(
      'zuzu_chat_history_v2',
      JSON.stringify([
        { id: 'c1', sender: 'user', text: 'I have a dentist appointment at 5 PM', timestamp: 1000 },
        { id: 'c2', sender: 'assistant', text: '[[EMOTION:warm_caring]] Got it, good luck!', timestamp: 1100 }
      ])
    );
    mockStorage.setItem(
      'zuzu_voice_sessions_v2',
      JSON.stringify([
        {
          id: 'v1',
          messages: [
            { id: 'vm1', sender: 'user', text: 'Remind me what tea I like', timestamp: 2000 },
            { id: 'vm2', sender: 'assistant', text: 'You love ginger tea.', timestamp: 2100 }
          ]
        }
      ])
    );

    const voiceContext = buildCrossModeContextHint('voice', 4);
    assert.match(voiceContext, /dentist appointment at 5 PM/);
    assert.doesNotMatch(voiceContext, /\[\[EMOTION/);
    assert.doesNotMatch(voiceContext, /ginger tea/);

    const textContext = buildCrossModeContextHint('text', 4);
    assert.match(textContext, /ginger tea/);
    assert.doesNotMatch(textContext, /dentist appointment/);
  });

  await check('Smart phone actions: call_phone (ACTION_DIAL), youtube_play, and Messenger honest limitation', async () => {
    nativeActions.length = 0;

    // 1. Call with number -> requires confirmation + ACTION_DIAL
    const callIntent = detectVoiceActionIntent('Call 01712345678');
    assert.equal(callIntent.hasActionIntent, true);
    assert.equal(callIntent.intentType, 'call_phone');
    assert.equal(callIntent.requiresConfirmation, true);
    const callAction = buildPendingActionFromIntent(callIntent, false);
    assert.ok(callAction && callAction.kind === 'call_phone');
    const callExec = await executeConfirmedPhoneAction(callAction);
    assert.equal(callExec.ok, true);
    assert.equal(nativeActions[0].method, 'dialPhoneNumber');
    assert.equal(nativeActions[0].payload.phoneNumber, '01712345678');

    // 2. Call without number -> asks politely instead of guessing or requesting Contacts permission
    const ambiguousCall = detectVoiceActionIntent('Call Mom');
    assert.equal(ambiguousCall.hasActionIntent, true);
    assert.equal(ambiguousCall.intentType, 'call_phone');
    assert.equal(Boolean(ambiguousCall.requiresConfirmation), false);
    assert.match(ambiguousCall.spokenConfirmation, /number/i);

    // 3. YouTube play -> requires confirmation + search query, never claims ad skip
    const ytIntent = detectVoiceActionIntent('Play lo-fi chill beats on YouTube');
    assert.equal(ytIntent.hasActionIntent, true);
    assert.equal(ytIntent.intentType, 'youtube_play');
    assert.equal(ytIntent.requiresConfirmation, true);
    const ytAction = buildPendingActionFromIntent(ytIntent, false);
    assert.ok(ytAction && ytAction.kind === 'youtube_play');
    assert.match(ytAction.query.toLowerCase(), /lo-fi chill beats/);
    const ytExec = await executeConfirmedPhoneAction(ytAction);
    assert.equal(ytExec.ok, true);
    assert.equal(nativeActions[1].method, 'openYouTubeSearch');

    // 4. Messenger draft -> requires confirmation + honest platform limitation note
    const msgIntent = detectVoiceActionIntent('Send message on Messenger to Rahim saying I reached home');
    assert.equal(msgIntent.hasActionIntent, true);
    assert.equal(msgIntent.intentType, 'send_message');
    assert.equal(msgIntent.requiresConfirmation, true);
    const msgAction = buildPendingActionFromIntent(msgIntent, false);
    assert.ok(msgAction && msgAction.kind === 'send_message');
    assert.equal(msgAction.limitationNote, MESSENGER_HONEST_LIMITATION_EN);
    const msgExec = await executeConfirmedPhoneAction(msgAction);
    assert.equal(msgExec.ok, true);
    assert.equal(nativeActions[2].method, 'openMessagingDraft');
  });

  await check('Internal voice diagnostics record stages without touching UI state', () => {
    const id = beginVoiceTurnDiagnostics('dashboard_inline');
    markVoiceTurnStage(id, 'speech_end');
    markVoiceTurnStage(id, 'llm_first_token');
    markVoiceTurnStage(id, 'tts_first_request');
    markVoiceTurnStage(id, 'tts_first_audio');
    markVoiceTurnStage(id, 'tts_complete');

    const recent = getRecentVoiceDiagnostics();
    const last = recent[recent.length - 1];
    assert.equal(last.turnId, id);
    assert.equal(last.mode, 'dashboard_inline');
    assert.equal(last.ttsChunkCount, 1);
    const summary = summarizeVoiceLatencyMs(last);
    assert.equal(typeof summary.speechEndToAudioMs, 'number');
  });

  await check('Simplified 7 personalities include Zen G (tui-tukari) & legacy modes migrate cleanly', () => {
    const ids = Object.keys(PERSONALITIES);
    assert.deepEqual(ids, ['Normal', 'Friendly', 'Professional', 'Funny', 'GF Mode', 'Zen G', 'Custom']);

    const zenPrompt = buildUnifiedSystemInstruction({
      personality: 'Zen G',
      voiceIdentity: 'female',
      isVoiceMode: true,
      memories: []
    });
    assert.match(zenPrompt, /তুই/);

    mockStorage.clear();
    mockStorage.setItem(
      'zuzu_settings_v2',
      JSON.stringify({ activePersonality: 'Flirty', previousPersonality: 'Motivational' })
    );
    const loaded = getAppSettings();
    assert.equal(loaded.activePersonality, 'Normal');
    assert.equal(loaded.previousPersonality, 'Normal');
    assert.equal(loaded.orbStyle, 'celestial_iris');
  });

  await check('Dynamic multilingual resolver accepts standard, regional, and arbitrary BCP-47 locales', () => {
    assert.equal(resolveSupportedLanguageInfo('auto').code, 'auto');
    assert.equal(resolveSupportedLanguageInfo('bn-BD').shortLabel, 'বাংলা');
    const custom = resolveSupportedLanguageInfo('es-MX');
    assert.equal(custom.code, 'es-MX');
    assert.equal(custom.ttsLocale, 'es-MX');
    assert.ok(custom.label.length > 0);
  });

  await check('App launch intents support Facebook, YouTube, Bengali commands & honest not-installed errors', async () => {
    nativeActions.length = 0;
    const fb = detectVoiceActionIntent('Open Facebook');
    assert.equal(fb.intentType, 'open_app');
    assert.equal(fb.appTarget, 'Facebook');
    const fbRes = await executeAppLaunchIntent(fb, false);
    assert.equal(fbRes.executed, true);
    assert.match(fbRes.message, /Opening Facebook/i);

    const ytBn = detectVoiceActionIntent('ইউটিউব খোলো');
    assert.equal(ytBn.intentType, 'open_app');
    assert.equal(ytBn.appTarget, 'YouTube');
    const ytRes = await executeAppLaunchIntent(ytBn, true);
    assert.equal(ytRes.executed, true);

    const missing = detectVoiceActionIntent('Open Blender Mobile');
    assert.equal(missing.intentType, 'open_app');
    const missingRes = await executeAppLaunchIntent(missing, false);
    assert.equal(missingRes.executed, false);
    assert.match(missingRes.message, /not installed/i);
  });

  await check('Celestial Iris orb renders across all 5 states & UI invariants hold in source files', () => {
    assert.equal(SMART_ORB_STYLE_IDS.includes('celestial_iris'), true);
    const noop = () => {};
    const mockCtx: any = {
      clearRect: noop,
      save: noop,
      restore: noop,
      beginPath: noop,
      arc: noop,
      ellipse: noop,
      clip: noop,
      fillRect: noop,
      fill: noop,
      stroke: noop,
      moveTo: noop,
      lineTo: noop,
      translate: noop,
      rotate: noop,
      createRadialGradient: () => ({ addColorStop: noop }),
      globalCompositeOperation: 'source-over',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1
    };
    for (const st of ['idle', 'listening', 'thinking', 'speaking', 'error'] as const) {
      drawSmartOrb('celestial_iris', mockCtx, 300, {
        t: 1.5,
        level: st === 'speaking' ? 0.8 : 0.25,
        glow: 1,
        state: st,
        pal: getOrbPalette('purple', st === 'error')
      });
    }

    const dashSrc = fs.readFileSync(path.resolve('src/components/DashboardView.tsx'), 'utf8');
    assert.doesNotMatch(dashSrc, /<WeatherCard/);
    const muteSlice = dashSrc.slice(dashSrc.indexOf('const handleToggleMute'), dashSrc.indexOf('const handleOrbTap'));
    assert.doesNotMatch(muteSlice, /stopSpeaking\(/);

    const settingsSrc = fs.readFileSync(path.resolve('src/components/SettingsView.tsx'), 'utf8');
    assert.doesNotMatch(settingsSrc, /Girlfriend \(GF\) Mode Configuration/);
    assert.doesNotMatch(settingsSrc, /GF Mode Intensity Level/);
  });

  await check('Zero robotic TTS fallback in audio pipeline and Messenger/Instagram launch intents work', () => {
    const audioSrc = fs.readFileSync(path.resolve('src/utils/audio.ts'), 'utf8');
    assert.match(audioSrc, /speakWithGeminiVoice/);
    assert.doesNotMatch(audioSrc, /speakWithDeviceFallback/);
    assert.doesNotMatch(audioSrc, /speakWithBrowserSpeech/);
    assert.doesNotMatch(audioSrc, /speechSynthesis\.speak/);

    const msg = detectVoiceActionIntent('Can you open Facebook Messenger for me?');
    assert.equal(msg.intentType, 'open_app');
    assert.equal(msg.appTarget, 'Messenger');
    assert.equal(msg.appLaunchPayload?.packageName, 'com.facebook.orca');

    const ig = detectVoiceActionIntent('Please open Instagram');
    assert.equal(ig.intentType, 'open_app');
    assert.equal(ig.appTarget, 'Instagram');
    assert.equal(ig.appLaunchPayload?.packageName, 'com.instagram.android');

    const igBn = detectVoiceActionIntent('ইন্সটাগ্রাম খোলো');
    assert.equal(igBn.intentType, 'open_app');
    assert.equal(igBn.appTarget, 'Instagram');
  });

  await check('Screen Share replaces Screen Assistant with compliant Android MediaProjection manifest', () => {
    assert.equal(fs.existsSync(path.resolve('src/components/ScreenAssistantModal.tsx')), false);
    assert.equal(fs.existsSync(path.resolve('src/components/ScreenShareModal.tsx')), true);
    assert.equal(fs.existsSync(path.resolve('src/utils/screenShare.ts')), true);

    const dashSrc = fs.readFileSync(path.resolve('src/components/DashboardView.tsx'), 'utf8');
    assert.match(dashSrc, /ScreenShareModal/);
    assert.match(dashSrc, /Screen Share/);
    assert.doesNotMatch(dashSrc, /ScreenAssistantModal/);

    const manifestSrc = fs.readFileSync(path.resolve('android/app/src/main/AndroidManifest.xml'), 'utf8');
    assert.match(manifestSrc, /FOREGROUND_SERVICE_MEDIA_PROJECTION/);
    assert.match(manifestSrc, /ZuzuScreenShareService/);
    assert.match(manifestSrc, /com\.facebook\.orca/);
    assert.match(manifestSrc, /com\.instagram\.android/);
  });

  await check('Gemini 429 quota classifier separates RPM/TPM vs RPD vs billing and computes bounded Retry-After backoff', () => {
    const rpm = classifyGeminiError({
      httpStatus: 429,
      retryAfterHeader: '4',
      errorOrMessage: 'Resource has been exhausted (e.g. check quota). Per minute limit exceeded.',
      source: 'tts'
    });
    assert.equal(rpm.isRateLimit, true);
    assert.equal(rpm.quotaScope, 'rpm_or_tpm');
    assert.equal(rpm.retryAfterMs, 4000);
    assert.equal(rpm.retryable, true);
    assert.match(formatLocalizedGeminiError(rpm, false), /~?4s\b/i);
    assert.match(formatLocalizedGeminiError(rpm, true), /অপেক্ষা/);

    const retryInfoErr = classifyGeminiError({
      httpStatus: 429,
      errorOrMessage: {
        message: 'Quota exceeded for quota metric "Generate requests per day". Please retry in 2.5s.',
        details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '2.5s' }]
      }
    });
    assert.equal(retryInfoErr.quotaScope, 'daily_rpd');
    assert.equal(retryInfoErr.retryable, false);
    assert.equal(retryInfoErr.retryAfterMs, 2500);
    assert.match(formatLocalizedGeminiError(retryInfoErr, false), /daily/i);
    assert.match(formatLocalizedGeminiError(retryInfoErr, true), /দৈনিক/);

    const zeroLimit = classifyGeminiError({
      httpStatus: 429,
      errorOrMessage: 'Quota exceeded: limit: 0 for model gemini-3.8-flash-tts'
    });
    assert.equal(zeroLimit.quotaScope, 'zero_limit_or_billing');
    assert.equal(zeroLimit.retryable, false);

    const b0 = computeExponentialBackoffMs({ attempt: 0, baseDelayMs: 900, maxWaitMs: 8500 });
    assert.equal(b0.shouldWait, true);
    assert.ok(b0.waitMs >= 900 && b0.waitMs <= 1600);
    const bTooLong = computeExponentialBackoffMs({ attempt: 0, retryAfterMs: 45000, maxWaitMs: 8500 });
    assert.equal(bTooLong.shouldWait, false);
  });

  await check('Conversation token budget trims older messages while keeping latest prompt intact', () => {
    const history = Array.from({ length: 14 }, (_, idx) => ({
      sender: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text: idx === 13 ? 'Latest multi-line question about building an app cleanly without hitting quota.' : 'Older detailed turn '.repeat(35)
    }));
    const trimmed = trimConversationHistoryForTokenBudget(history, { maxMessages: 8, maxTotalChars: 4800, maxOlderMessageChars: 460 });
    assert.ok(trimmed.length <= 8);
    assert.equal(trimmed[trimmed.length - 1].text, history[13].text);
    const totalChars = trimmed.reduce((s, m) => s + m.text.length, 0);
    assert.ok(totalChars <= 4800);
  });

  await check('Multi-sentence 2-4 line prose skips pre-flight reminder JSON check instantaneously', () => {
    const prose =
      'Today I visited the library and it reminded me of my college days.\n' +
      'Can you explain how photosynthesis works in plants and why chlorophyll reflects green light?\n' +
      'Please give a clear answer with two examples.';
    assert.equal(looksLikeReminderCreation(prose), false);
    assert.equal(looksLikeReminderCreation('Remind me to call mom at 8 PM'), true);
    assert.equal(looksLikeReminderCreation('সকাল ৮টায় ওষুধ খাওয়ার কথা মনে করিয়ে দিও'), true);
  });

  await check('Verb-first Bengali & stacked-filler English app launch commands + honest installed/blocked reporting', async () => {
    const stackedEn = detectVoiceActionIntent('Please open the Facebook app now please');
    assert.equal(stackedEn.intentType, 'open_app');
    assert.equal(stackedEn.appTarget, 'Facebook');

    const bnVerbFb = detectVoiceActionIntent('খোলো ফেসবুক');
    assert.equal(bnVerbFb.intentType, 'open_app');
    assert.equal(bnVerbFb.appTarget, 'Facebook');

    const bnVerbMsg = detectVoiceActionIntent('ওপেন করো মেসেঞ্জার');
    assert.equal(bnVerbMsg.intentType, 'open_app');
    assert.equal(bnVerbMsg.appTarget, 'Messenger');

    const bnVerbYt = detectVoiceActionIntent('চালু করো ইউটিউব');
    assert.equal(bnVerbYt.intentType, 'open_app');
    assert.equal(bnVerbYt.appTarget, 'YouTube');

    const blockedOutcome = await executeAppLaunchIntent(
      {
        hasActionIntent: true,
        intentType: 'open_app',
        appTarget: 'BlockedTestApp',
        appLaunchPayload: { appName: 'BlockedTestApp', packageName: 'com.blocked.test' },
        spokenConfirmation: ''
      },
      false
    );
    assert.equal(blockedOutcome.executed, false);
    assert.equal(blockedOutcome.installed, true);
    assert.match(blockedOutcome.message, /installed/i);
    assert.doesNotMatch(blockedOutcome.message, /not installed/i);
  });

  await check('Text chat diagnostics, retry meta, and honest /api/tts HTTP errors are configured', () => {
    const cid = beginVoiceTurnDiagnostics('text_chat');
    markVoiceTurnStage(cid, 'api_response_received');
    markVoiceTurnStage(cid, 'llm_first_token');
    updateVoiceTurnMeta(cid, { modelUsed: 'gemini-3.5-flash-lite', retriesDelta: 1, backoffMsDelta: 950, sttSource: 'native_speech' });
    markVoiceTurnStage(cid, 'llm_complete');

    const report = getPerformanceDiagnosticsReport();
    const rec = report.turns.find((t) => t.turnId === cid);
    assert.ok(rec);
    assert.equal(rec.retries, 1);
    assert.equal(rec.backoffMs, 950);
    assert.equal(rec.modelUsed, 'gemini-3.5-flash-lite');
    assert.equal(typeof rec.summary.apiResponseMs, 'number');
    assert.equal(typeof rec.summary.totalGenerationMs, 'number');

    const srvSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    assert.doesNotMatch(srvSrc, /Using device speech synthesis fallback/);
    assert.match(srvSrc, /X-Accel-Buffering/);
    assert.match(srvSrc, /Retry-After/);
    assert.match(srvSrc, /\/api\/latency-test/);
    assert.match(srvSrc, /\/api\/connection-test/);
  });

  await check('5 Gemini voices (Aoede, Kore, Fenrir, Puck, Charon), 12 Dashboard languages & merged Settings', async () => {
    const { GEMINI_VOICE_OPTIONS, getDefaultGeminiVoiceForIdentity } = await import('../src/constants/personalities.ts');
    const { DASHBOARD_LANGUAGE_OPTIONS, buildUnifiedSystemInstruction, detectMessageLanguage } = await import('../src/utils/conversationEngine.ts');

    assert.deepEqual(
      GEMINI_VOICE_OPTIONS.map((v) => `${v.id}:${v.gender}`),
      ['Aoede:female', 'Kore:female', 'Fenrir:male', 'Puck:male', 'Charon:male']
    );
    assert.equal(getDefaultGeminiVoiceForIdentity('male').id, 'Fenrir');
    assert.equal(getDefaultGeminiVoiceForIdentity('female').id, 'Kore');

    assert.equal(DASHBOARD_LANGUAGE_OPTIONS.length, 12);
    assert.equal(DASHBOARD_LANGUAGE_OPTIONS[0].code, 'auto');
    assert.ok(DASHBOARD_LANGUAGE_OPTIONS.some((l) => l.code === 'bn-BD'));
    assert.ok(DASHBOARD_LANGUAGE_OPTIONS.some((l) => l.code === 'ja-JP'));

    // Language preference never locks out other languages user requests or speaks
    const autoLangPrompt = buildUnifiedSystemInstruction({
      personality: 'Normal',
      voiceIdentity: 'male',
      isVoiceMode: false,
      recognitionLanguage: 'en-US',
      detectedLanguage: detectMessageLanguage('Comment allez-vous ?', 'en-US'),
      memories: []
    });
    assert.match(autoLangPrompt, /automatically detect|switch/i);

    const settingsSrc = fs.readFileSync(path.resolve('src/components/SettingsView.tsx'), 'utf8');
    assert.doesNotMatch(settingsSrc, /id:\s*'voice_speech'/);
    assert.doesNotMatch(settingsSrc, /activeCategory === 'voice_speech'/);
    assert.match(settingsSrc, /Run Latency Test/);
    assert.match(settingsSrc, /Privacy &amp; Data Security/);
  });

  await check('Header-only Gemini API auth (no ?key= query), no auto cloud upload & Android Keystore synced', async () => {
    const { getAllBackupPayload } = await import('../src/utils/storage.ts');
    const apiCfgSrc = fs.readFileSync(path.resolve('src/utils/apiConfig.ts'), 'utf8');
    const srvSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
    const vaultSrc = fs.readFileSync(path.resolve('src/utils/userCloudVault.ts'), 'utf8');
    const settingsSrc = fs.readFileSync(path.resolve('src/components/SettingsView.tsx'), 'utf8');

    assert.doesNotMatch(apiCfgSrc, /generativelanguage[^\n]*\?key=/);
    assert.doesNotMatch(srvSrc, /generativelanguage[^\n]*\?key=/);
    assert.match(apiCfgSrc, /'x-goog-api-key'/);
    assert.match(srvSrc, /'x-goog-api-key'/);
    assert.match(apiCfgSrc, /runGeminiLatencyAndConnectionTest/);

    // Verify API key is never included in cloud backup payloads and no automatic upload triggers remain
    mockStorage.clear();
    mockStorage.setItem('zuzu_settings_v2', JSON.stringify({ customGeminiApiKey: 'AIzaTestSecretShouldNotBackup' }));
    const backup = getAllBackupPayload();
    assert.equal('customGeminiApiKey' in backup.settings, false);
    assert.doesNotMatch(appSrc, /pushActiveVaultToCloud/);
    const hydrateSlice = vaultSrc.slice(
      vaultSrc.indexOf('export async function hydrateUserIsolatedWorkspace'),
      vaultSrc.indexOf('export async function pushActiveVaultToCloud')
    );
    assert.doesNotMatch(hydrateSlice, /pushActiveVaultToCloud/);
    assert.doesNotMatch(settingsSrc, /await pushActiveVaultToCloud\(firebaseUser, true\)\.catch/);

    // Verify Keystore AES-GCM methods exist in both android/ and native-android/ for CI APK builds
    for (const javaRel of [
      'android/app/src/main/java/com/zuzu/ai/assistant/ZuzuNativeBridgePlugin.java',
      'native-android/app/src/main/java/com/zuzu/ai/assistant/ZuzuNativeBridgePlugin.java'
    ]) {
      const javaSrc = fs.readFileSync(path.resolve(javaRel), 'utf8');
      assert.match(javaSrc, /AndroidKeyStore/);
      assert.match(javaSrc, /AES\/GCM\/NoPadding/);
      assert.match(javaSrc, /setSecureCredential/);
      assert.match(javaSrc, /getSecureCredential/);
      assert.match(javaSrc, /removeSecureCredential/);
    }
  });

  await check('Screen Share native bridge, /api/analyze-screen parity, and clean Android/CI sync hold', async () => {
    const {
      startScreenShare,
      stopScreenShare,
      captureFreshScreenFrame,
      getScreenShareSnapshot
    } = await import('../src/utils/screenShare.ts');

    // Mock native ZuzuNative Screen Share returning native Java field names (active, granted, frameBase64, timestampMs)
    const sampleFrame = 'A'.repeat(64);
    mockWindow.Capacitor.isPluginAvailable = () => true;
    mockWindow.Capacitor.Plugins.ZuzuNative.startScreenShare = async () => ({
      active: true,
      granted: true,
      width: 720,
      height: 1280,
      frameBase64: sampleFrame,
      timestampMs: 1700000000000
    });
    mockWindow.Capacitor.Plugins.ZuzuNative.captureScreenShareFrame = async () => ({
      active: true,
      frameBase64: sampleFrame,
      width: 720,
      height: 1280,
      timestampMs: 1700000001000
    });
    mockWindow.Capacitor.Plugins.ZuzuNative.stopScreenShare = async () => ({ active: false });

    const startedRes = await startScreenShare();
    assert.equal(startedRes.started, true);
    assert.equal(startedRes.source, 'native');
    assert.equal(getScreenShareSnapshot().latestFrameBase64, sampleFrame);
    const frameRes = await captureFreshScreenFrame();
    assert.equal(frameRes, sampleFrame);
    await stopScreenShare();
    assert.equal(getScreenShareSnapshot().isSharing, false);

    // Contract parity between ScreenShareModal and server /api/analyze-screen
    const srvSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    const modalSrc = fs.readFileSync(path.resolve('src/components/ScreenShareModal.tsx'), 'utf8');
    assert.match(srvSrc, /const\s*\{\s*imageBase64,\s*query,\s*prompt/);
    assert.match(modalSrc, /data\?\.text\s*\|\|\s*data\?\.analysis/);

    // Parity between native-android/ and android/ Java & XML resources
    for (const rel of [
      'app/src/main/java/com/zuzu/ai/assistant/ZuzuNativeBridgePlugin.java',
      'app/src/main/java/com/zuzu/ai/assistant/ZuzuAutomationPlugin.java',
      'app/src/main/java/com/zuzu/ai/assistant/ZuzuScreenShareService.java',
      'app/src/main/res/values/zuzu_automation_strings.xml',
      'app/src/main/res/xml/zuzu_accessibility_config.xml'
    ]) {
      const a = fs.readFileSync(path.resolve('native-android', rel), 'utf8');
      const b = fs.readFileSync(path.resolve('android', rel), 'utf8');
      assert.equal(a, b, `Mismatch between native-android/${rel} and android/${rel}`);
    }

    // No stale root zip patches & clean CI build workflow
    assert.equal(fs.existsSync(path.resolve('zuzu-patch.zip')), false);
    const ciYml = fs.readFileSync(path.resolve('.github/workflows/build-apk.yml'), 'utf8');
    assert.doesNotMatch(ciYml, /unzip -q -o zuzu-patch\.zip/);
    assert.match(ciYml, /verify_upgrade_17_points\.ts/);
  });

  console.log(`\nALL ${passed} UPGRADE VERIFICATION TESTS PASSED.`);
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('TEST FAILURE:', err);
    process.exit(1);
  });
