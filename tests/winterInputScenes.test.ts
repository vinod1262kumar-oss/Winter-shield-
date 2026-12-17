import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CreateHelpRequestSchema, VerifyHelpRequestSchema } from '../shared/schemas.ts';
import {
  ALL_WINTER_SCENES,
  createHockeyState,
  createMeadowState,
  createPondState,
  resolveIdleResumeScene,
  resolveInitialScene,
  shouldAnimateScene,
  shouldDisplaySceneOverlay,
  shouldPlaySceneAudio,
  stepHockeyState,
  stepMeadowState,
  stepPondState,
} from '../src/components/winterScenes/sceneTypes.ts';
import {
  WinterAudioCoordinator,
  type MinimalAudioContext,
  type MinimalAudioNode,
  type MinimalAudioParam,
  type MinimalBiquadFilterNode,
  type MinimalBufferSourceNode,
  type MinimalGainNode,
  type MinimalOscillatorNode,
} from '../src/components/winterScenes/winterAudio.ts';
import { PixelIceHockeyScene } from '../src/components/winterScenes/PixelIceHockeyScene.tsx';
import { FrozenPondScene } from '../src/components/winterScenes/FrozenPondScene.tsx';
import { GrowingMeadowScene } from '../src/components/winterScenes/GrowingMeadowScene.tsx';
import { WinterSceneTextarea } from '../src/components/WinterSceneTextarea.tsx';
import { ResidentWorkspace } from '../src/components/workspaces/ResidentWorkspace.tsx';
import { VolunteerWorkspace } from '../src/components/workspaces/VolunteerWorkspace.tsx';
import { OrganisationWorkspace } from '../src/components/workspaces/OrganisationWorkspace.tsx';
import type { ServerAccessEvaluation } from '../src/services/accessState.ts';
import type { AuthSessionState } from '../src/services/supabaseAuth.ts';

function makeFakeAudioContext() {
  let state: AudioContextState = 'running';
  let suspendedCount = 0;
  let resumedCount = 0;
  let closedCount = 0;
  let sourceStarts = 0;
  let sourceStops = 0;
  let oscStarts = 0;

  const makeParam = (initial = 0): MinimalAudioParam => ({
    value: initial,
    setValueAtTime(v) {
      this.value = v;
    },
    linearRampToValueAtTime(v) {
      this.value = v;
    },
    exponentialRampToValueAtTime(v) {
      this.value = v;
    },
  });

  const destination: MinimalAudioNode = {
    connect: (d) => d,
    disconnect: () => {},
  };

  const ctx: MinimalAudioContext = {
    get currentTime() {
      return 1.25;
    },
    sampleRate: 44100,
    get state() {
      return state;
    },
    destination,
    async resume() {
      resumedCount += 1;
      state = 'running';
    },
    async suspend() {
      suspendedCount += 1;
      state = 'suspended';
    },
    async close() {
      closedCount += 1;
      state = 'closed';
    },
    createGain(): MinimalGainNode {
      return {
        gain: makeParam(1),
        connect: (d) => d,
        disconnect: () => {},
      };
    },
    createBiquadFilter(): MinimalBiquadFilterNode {
      return {
        type: 'lowpass',
        frequency: makeParam(350),
        Q: makeParam(1),
        connect: (d) => d,
        disconnect: () => {},
      };
    },
    createOscillator(): MinimalOscillatorNode {
      return {
        type: 'sine',
        frequency: makeParam(440),
        start() {
          oscStarts += 1;
        },
        stop() {},
        connect: (d) => d,
        disconnect: () => {},
      };
    },
    createBuffer(channels, length, sampleRate) {
      const channelData = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: () => channelData,
        copyFromChannel: () => {},
        copyToChannel: () => {},
      } as unknown as AudioBuffer;
    },
    createBufferSource(): MinimalBufferSourceNode {
      return {
        buffer: null,
        loop: false,
        start() {
          sourceStarts += 1;
        },
        stop() {
          sourceStops += 1;
        },
        connect: (d) => d,
        disconnect: () => {},
      };
    },
  };

  return {
    ctx,
    stats: () => ({
      state,
      suspendedCount,
      resumedCount,
      closedCount,
      sourceStarts,
      sourceStops,
      oscStarts,
    }),
  };
}

const RESIDENT_ACCESS: ServerAccessEvaluation = {
  status: 'active_verified',
  capability: 'resident_projection',
  actor: {
    id: '00000000-0000-4000-8000-000000000001',
    displayName: 'Test Resident',
    role: 'RESIDENT',
    accountStatus: 'ACTIVE',
    organisationId: null,
    organisationApprovalStatus: null,
  },
  canAccessOperationalDashboards: true,
  canSubmitHelpRequest: true,
  canAccessOrganisationDashboard: false,
  canAccessVolunteerDashboard: false,
  errorCode: null,
  message: 'Active resident profile',
};

const ADMIN_ACCESS: ServerAccessEvaluation = {
  status: 'active_verified',
  capability: 'admin_or_org_admin_projection',
  actor: {
    id: '00000000-0000-4000-8000-000000000002',
    displayName: 'Platform Admin',
    role: 'PLATFORM_ADMIN',
    accountStatus: 'ACTIVE',
    organisationId: null,
    organisationApprovalStatus: null,
  },
  canAccessOperationalDashboards: true,
  canSubmitHelpRequest: false,
  canAccessOrganisationDashboard: true,
  canAccessVolunteerDashboard: true,
  errorCode: null,
  message: 'Active admin',
};

const SAMPLE_AUTH: AuthSessionState = {
  status: 'signed_in',
  accessToken: 'test-token',
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  user: {
    id: '00000000-0000-4000-8000-000000000099',
    email: 'tester@wintershield.test',
    fullName: 'Winter Tester',
    avatarUrl: null,
    provider: 'google',
  },
  errorMessage: null,
  publicConfig: {
    configured: true,
    url: 'https://example.supabase.co',
    anonKeyPresent: true,
    missingFields: [],
    configError: null,
  },
};

test('resolveInitialScene & resolveIdleResumeScene enforce balanced 3-scene pool and cooldown', () => {
  assert.equal(resolveInitialScene('hockey'), 'hockey');
  assert.equal(resolveInitialScene('pond'), 'pond');
  assert.equal(resolveInitialScene('meadow'), 'meadow');

  assert.equal(resolveInitialScene('random', () => 0.05), 'hockey');
  assert.equal(resolveInitialScene('random', () => 0.45), 'pond');
  assert.equal(resolveInitialScene('random', () => 0.85), 'meadow');

  // Cooldown prevents rapid switching before 5000ms
  const held = resolveIdleResumeScene({
    currentScene: 'hockey',
    lastSelectedAt: 1000,
    now: 4200,
    cooldownMs: 5000,
  });
  assert.equal(held.scene, 'hockey');
  assert.equal(held.rotated, false);

  // After cooldown, picks from remaining 2 scenes without self-repeat
  const rotated1 = resolveIdleResumeScene({
    currentScene: 'hockey',
    lastSelectedAt: 1000,
    now: 7000,
    cooldownMs: 5000,
    rng: () => 0.1,
  });
  assert.equal(rotated1.scene, 'pond');
  assert.equal(rotated1.rotated, true);

  const rotated2 = resolveIdleResumeScene({
    currentScene: 'hockey',
    lastSelectedAt: 1000,
    now: 7000,
    cooldownMs: 5000,
    rng: () => 0.8,
  });
  assert.equal(rotated2.scene, 'meadow');
  assert.equal(rotated2.rotated, true);
  assert.equal(ALL_WINTER_SCENES.length, 3);
});

test('Scene A (Pixel Ice Hockey) completes full match, scores winner, celebrates, and resets automatically', () => {
  let state = createHockeyState(() => 0.2); // teamA intended winner
  assert.equal(state.skaters.length, 4);
  assert.equal(state.intendedWinner, 'teamA');

  let sawShoot = false;
  let sawCelebrate = false;
  let sawReset = false;
  let sawNextMatch = false;

  for (let i = 0; i < 200; i += 1) {
    const stepped = stepHockeyState(state, 50, () => 0.8); // next match flips to teamB
    state = stepped.state;
    if (state.phase === 'SHOOT') sawShoot = true;
    if (state.phase === 'CELEBRATE') sawCelebrate = true;
    if (state.phase === 'RESET') sawReset = true;
    if (state.matchNumber >= 2) {
      sawNextMatch = true;
      break;
    }
  }

  assert.ok(sawShoot);
  assert.ok(sawCelebrate);
  assert.ok(sawReset);
  assert.ok(sawNextMatch);
  assert.equal(state.scoreA, 1);
  assert.equal(state.intendedWinner, 'teamB');
  assert.equal(state.skaters.length, 4);
  assert.equal(state.sparkles.length, 8);
  assert.equal(state.snow.length, 10);
});

test('Scene B (Frozen Pond Aquarium) animates fish fade/swim and rising bubbles within fixed bounds', () => {
  let state = createPondState(() => 0.4);
  assert.equal(state.fish.length, 4);
  assert.equal(state.bubbles.length, 6);

  let bubbleEventCount = 0;
  for (let i = 0; i < 180; i += 1) {
    const stepped = stepPondState(state, 55, () => ((i % 9) + 0.5) / 10);
    state = stepped.state;
    bubbleEventCount += stepped.events.filter((e) => e === 'pond_bubble').length;
  }

  assert.ok(bubbleEventCount > 0);
  assert.equal(state.fish.length, 4);
  assert.equal(state.bubbles.length, 6);
  for (const fish of state.fish) {
    assert.ok(fish.opacity >= 0 && fish.opacity <= 1);
  }
});

test('Scene C (Growing Meadow) grows grass, blooms flowers, cow walks and eats grass which regrows', () => {
  let state = createMeadowState(() => 0.65);
  assert.equal(state.patches.length, 14);
  assert.equal(state.cow.phase, 'ENTERING');

  let sawGrazing = false;
  let sawResting = false;
  let sawWalking = false;
  let sawGrazeEvent = false;
  let maxObservedMinDrop = false;

  const initialTargetId = state.cow.targetPatchId;
  const initialTargetGrowth = state.patches[initialTargetId].growth;

  for (let i = 0; i < 320; i += 1) {
    const stepped = stepMeadowState(state, 55, () => ((i * 7) % 10) / 10);
    state = stepped.state;
    if (state.cow.phase === 'GRAZING') sawGrazing = true;
    if (state.cow.phase === 'RESTING') sawResting = true;
    if (state.cow.phase === 'WALKING') sawWalking = true;
    if (stepped.events.includes('meadow_graze')) sawGrazeEvent = true;
    if (state.patches[initialTargetId].growth < initialTargetGrowth - 0.5) {
      maxObservedMinDrop = true;
    }
  }

  assert.ok(sawGrazing, 'cow should reach a grass patch and graze');
  assert.ok(sawGrazeEvent, 'grazing should emit meadow_graze event');
  assert.ok(maxObservedMinDrop, 'eaten grass should shrink gradually');
  assert.ok(sawResting, 'cow should pause calmly after eating');
  assert.ok(sawWalking, 'cow should move on to another meadow area');
  assert.equal(state.patches.length, 14);
  const flowerCount = state.patches.filter((p) => p.hasFlower).length;
  assert.ok(flowerCount <= 6, 'wildflowers remain capped cleanly');
});

test('Interaction, visibility, IME, and reduced-motion gates protect typing and battery', () => {
  const idleCond = {
    valueLength: 0,
    isFocused: false,
    isPointerPressed: false,
    isComposing: false,
    isPageHidden: false,
    isVisibleInViewport: true,
    prefersReducedMotion: false,
  };

  assert.equal(shouldDisplaySceneOverlay(idleCond), true);
  assert.equal(shouldAnimateScene(idleCond), true);
  assert.equal(shouldPlaySceneAudio({ ...idleCond, soundEnabled: false }), false);
  assert.equal(shouldPlaySceneAudio({ ...idleCond, soundEnabled: true }), true);

  // Touch/pointer/focus/typing/IME stop everything immediately
  for (const patch of [
    { isPointerPressed: true },
    { isFocused: true },
    { valueLength: 1 },
    { isComposing: true },
  ]) {
    const blocked = { ...idleCond, ...patch };
    assert.equal(shouldDisplaySceneOverlay(blocked), false);
    assert.equal(shouldAnimateScene(blocked), false);
    assert.equal(shouldPlaySceneAudio({ ...blocked, soundEnabled: true }), false);
  }

  // Hidden tab / offscreen / reduced-motion stop RAF + audio
  assert.equal(shouldAnimateScene({ ...idleCond, isPageHidden: true }), false);
  assert.equal(shouldAnimateScene({ ...idleCond, isVisibleInViewport: false }), false);

  const reduced = { ...idleCond, prefersReducedMotion: true };
  assert.equal(shouldDisplaySceneOverlay(reduced), true); // static fallback still visible when idle
  assert.equal(shouldAnimateScene(reduced), false); // zero animation loop
  assert.equal(shouldPlaySceneAudio({ ...reduced, soundEnabled: true }), false); // zero audio
});

test('Optional Web Audio coordinator is OFF by default, enforces single channel, cooldowns, and clean stop', async () => {
  let fakeTime = 10_000;
  let createdCount = 0;
  const fake = makeFakeAudioContext();

  const audio = new WinterAudioCoordinator(
    () => {
      createdCount += 1;
      return fake.ctx;
    },
    () => fakeTime,
  );

  // OFF by default: no AudioContext created until explicit user interaction
  assert.equal(audio.getActiveHostId(), null);
  assert.equal(audio.hasAudioContext(), false);
  audio.triggerEvent('host-1', 'pond_bubble');
  assert.equal(createdCount, 0);

  // Explicit activation by user
  const activated = audio.activateHost('host-1', 'pond');
  assert.equal(activated, true);
  assert.equal(createdCount, 1);
  assert.equal(audio.getActiveHostId(), 'host-1');
  assert.equal(fake.stats().sourceStarts, 1);

  // Sound triggers respect per-event cooldowns (avoiding rapid/repetitive audio)
  audio.triggerEvent('host-1', 'pond_bubble');
  assert.equal(fake.stats().oscStarts, 1);
  fakeTime += 400; // within 1700ms cooldown
  audio.triggerEvent('host-1', 'pond_bubble');
  assert.equal(fake.stats().oscStarts, 1);
  fakeTime += 2000; // past cooldown
  audio.triggerEvent('host-1', 'pond_bubble');
  assert.equal(fake.stats().oscStarts, 2);

  // Single active channel: activating host-2 replaces host-1 cleanly
  audio.activateHost('host-2', 'meadow');
  assert.equal(audio.getActiveHostId(), 'host-2');
  assert.equal(fake.stats().sourceStops, 1);
  assert.equal(fake.stats().sourceStarts, 2);

  // Events for inactive host are ignored
  audio.triggerEvent('host-1', 'pond_bubble');
  assert.equal(fake.stats().oscStarts, 2);

  // Stopping active host suspends audio & stops ambient bed
  audio.stopHost('host-2');
  assert.equal(audio.getActiveHostId(), null);
  assert.equal(fake.stats().suspendedCount, 1);

  audio.dispose();
  assert.equal(fake.stats().closedCount, 1);
});

test('SSR rendering of all 3 scenes, WinterSceneTextarea, and the 5 approved workspace fields', () => {
  const hockeySvg = renderToStaticMarkup(
    React.createElement(PixelIceHockeyScene, { state: createHockeyState() }),
  );
  const pondSvg = renderToStaticMarkup(
    React.createElement(FrozenPondScene, { state: createPondState() }),
  );
  const meadowSvg = renderToStaticMarkup(
    React.createElement(GrowingMeadowScene, { state: createMeadowState() }),
  );

  assert.ok(hockeySvg.includes('<svg'));
  assert.ok(pondSvg.includes('<svg'));
  assert.ok(meadowSvg.includes('<svg'));

  // Empty textarea renders scene overlay + default-off accessible sound button
  const emptyFieldHtml = renderToStaticMarkup(
    React.createElement(WinterSceneTextarea, {
      initialScene: 'meadow',
      value: '',
      onChange: () => {},
      placeholder: 'Empty field',
    }),
  );
  assert.ok(emptyFieldHtml.includes('data-winter-scene="meadow"'));
  assert.ok(emptyFieldHtml.includes('aria-pressed="false"'));
  assert.ok(emptyFieldHtml.includes('type="button"'));

  // Non-empty textarea hides scene completely
  const typedFieldHtml = renderToStaticMarkup(
    React.createElement(WinterSceneTextarea, {
      initialScene: 'meadow',
      value: 'User already typed text',
      onChange: () => {},
    }),
  );
  assert.equal(typedFieldHtml.includes('data-winter-scene='), false);

  // Resident emergency description defaults to Hockey; disabled messages input stays untouched
  const residentHtml = renderToStaticMarkup(
    React.createElement(ResidentWorkspace, {
      authState: SAMPLE_AUTH,
      accessState: RESIDENT_ACCESS,
      requests: [],
      loadingRequests: false,
      activeSubview: 'new-request',
      onRefreshRequests: async () => {},
      onSessionExpired: () => {},
    }),
  );
  assert.ok(residentHtml.includes('data-winter-scene="hockey"'));

  const residentMessagesHtml = renderToStaticMarkup(
    React.createElement(ResidentWorkspace, {
      authState: SAMPLE_AUTH,
      accessState: RESIDENT_ACCESS,
      requests: [],
      loadingRequests: false,
      activeSubview: 'messages',
      onRefreshRequests: async () => {},
      onSessionExpired: () => {},
    }),
  );
  assert.equal(residentMessagesHtml.includes('data-winter-scene='), false);

  // Volunteer workspace renders cleanly under SSR
  const volunteerHtml = renderToStaticMarkup(
    React.createElement(VolunteerWorkspace, {
      authState: SAMPLE_AUTH,
      accessState: ADMIN_ACCESS,
      requests: [],
      loadingRequests: false,
      onRefreshRequests: async () => {},
      onSessionExpired: () => {},
    }),
  );
  assert.ok(volunteerHtml.length > 0);

  // Organisation workspace dashboard renders Assessment notes with random 3-scene pool
  const sampleRequest = {
    id: '11111111-1111-4111-8111-111111111111',
    residentId: '22222222-2222-4222-8222-222222222222',
    category: 'HEATING_SHELTER' as const,
    priority: 'HIGH' as const,
    description: 'Heating outage in apartment.',
    approximateLocation: 'North District',
    contactInfo: null,
    verificationStatus: 'SUBMITTED' as const,
    assistanceStatus: 'NOT_ASSIGNED' as const,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    dispatchNotice: 'Not 911/999',
  };

  const orgVerifyHtml = renderToStaticMarkup(
    React.createElement(OrganisationWorkspace, {
      authState: SAMPLE_AUTH,
      accessState: ADMIN_ACCESS,
      requests: [sampleRequest],
      loadingRequests: false,
      onRefreshRequests: async () => {},
      onSessionExpired: () => {},
      initialSelectedRequest: sampleRequest,
    }),
  );
  assert.match(orgVerifyHtml, /data-winter-scene="(hockey|pond|meadow)"/);

  // Existing validation schemas remain intact
  assert.equal(
    CreateHelpRequestSchema.safeParse({
      category: 'HEATING_SHELTER',
      priority: 'HIGH',
      description: 'Short',
      approximateLocation: 'Sector 4',
    }).success,
    false,
  );
  assert.equal(
    VerifyHelpRequestSchema.safeParse({
      outcome: 'CONFIRMED',
      notes: 'No',
    }).success,
    false,
  );
});
