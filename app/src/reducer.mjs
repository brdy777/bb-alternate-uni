/**
 * Pure, deterministic event validation, RBAC enforcement, and state reducer
 * for the private Breaking Bad AU Writers' Room.
 *
 * Shared between the Cloudflare Worker runtime and automated Node tests.
 */

export const ROLES = new Set(['admin', 'editor', 'contributor', 'reader']);
export const EPISODE_STAGES = new Set(['template', 'riffing', 'outlined', 'drafting', 'locked']);
export const RIFF_KINDS = new Set(['Premise', 'Dialogue', 'Gag', 'Rewrite', 'Continuity']);
export const REVIEW_STATUSES = new Set([
  'accepted',
  'changes-requested',
  'declined',
  'alternate',
  'saved',
  'discussing',
]);
export const DECISION_STATUSES = new Set(['riffing', 'proposed', 'locked', 'alternate']);
export const DECISION_CATEGORIES = new Set(['Casting', 'Story / Structure', 'Running Gag', 'Lore']);
export const CASTING_STATUSES = new Set(['Riffing', 'Dual-Cast', 'Leading', 'Locked']);
export const GAG_STATUSES = new Set(['Riffing', 'Leading', 'Locked']);
export const SESSION_STATUSES = new Set(['raw', 'slotted']);
export const ACTS = new Set(['General', 'Teaser', 'Act I', 'Act II', 'Act III', 'Act IV']);

export class RoomError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function isEditor(role) {
  return role === 'admin' || role === 'editor';
}

export function canContribute(role) {
  return role === 'admin' || role === 'editor' || role === 'contributor';
}

export function normalizeLogin(login) {
  return String(login || '').trim().toLowerCase();
}

export function isValidGitHubLogin(login) {
  return /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(normalizeLogin(login));
}

export function cleanText(value, label, maxLen, required = true) {
  if (typeof value !== 'string' && value !== undefined && value !== null) {
    throw new RoomError(`Invalid ${label} field.`);
  }
  const s = value ?? '';
  if (s.length > maxLen) {
    throw new RoomError(`${label} exceeds ${maxLen} characters.`);
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s)) {
    throw new RoomError(`Remove control characters from ${label}.`);
  }
  if (typeof s.isWellFormed === 'function' && !s.isWellFormed()) {
    throw new RoomError(`Invalid text encoding in ${label}.`);
  }
  const trimmed = s.trim();
  if (required && !trimmed) {
    throw new RoomError(`Enter a value for ${label}.`);
  }
  return trimmed;
}

export function parseEpisodeCodes(raw) {
  const codes = typeof raw === 'string' ? raw.split(/[,\s]+/) : raw;
  if (!Array.isArray(codes)) return [];
  return Array.from(new Set(codes
    .filter(code => typeof code === 'string')
    .map(code => code.trim().toUpperCase())
    .filter(code => /^S\d\dE\d\d$/.test(code))));
}

export function slugify(text, fallback = 'entry') {
  return (
    String(text || fallback)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || fallback
  );
}

/**
 * Create a mutable deep clone of base room state used to replay events.
 * baseData has the shape:
 * {
 *   pilotScenes: [{ id, act, title }],
 *   pilotRiffs: [...],
 *   episodeIds: ['bb-s01e01', ...],
 *   episodeStages: { 'bb-s01e01': 'template', ... },
 *   episodeRiffs: {}, // { epId: [...] }
 *   sessions: [...],
 *   decisions: [...],
 *   casting: [...],
 *   gags: [...],
 *   scripts: [...],
 * }
 */
export function cloneBaseState(base) {
  return {
    pilotScenes: (base.pilotScenes || []).map(s => ({ ...s })),
    pilotRiffs: JSON.parse(JSON.stringify(base.pilotRiffs || [])),
    episodeIds: new Set(base.episodeIds || []),
    episodeStages: { ...(base.episodeStages || {}) },
    episodeRiffs: JSON.parse(JSON.stringify(base.episodeRiffs || {})),
    sessions: JSON.parse(JSON.stringify(base.sessions || [])),
    decisions: JSON.parse(JSON.stringify(base.decisions || [])),
    casting: JSON.parse(JSON.stringify(base.casting || [])),
    castingPitches: JSON.parse(JSON.stringify(base.castingPitches || [])),
    gags: JSON.parse(JSON.stringify(base.gags || [])),
    gagPitches: JSON.parse(JSON.stringify(base.gagPitches || [])),
    scripts: JSON.parse(JSON.stringify(base.scripts || [])),
    scriptNotes: JSON.parse(JSON.stringify(base.scriptNotes || {})),
  };
}

/**
 * Validate and apply a single structured event onto mutable `state`.
 * Enforces RBAC strictly based on `event.role` and returns `{ scope, target_id, changed_id, normalized_payload }`.
 */
export function applyEvent(state, event) {
  const { seq, actor, role, created_at: at, target_id: persistedTargetId } = event;
  const data = event.payload || {};
  const action = data.action;

  if (!ROLES.has(role)) throw new RoomError('Invalid user role.', 403);
  if (!canContribute(role)) throw new RoomError('Read-only members cannot submit or edit.', 403);
  if (typeof action !== 'string' || !action) throw new RoomError('Choose an action.');

  // ---- 1. PILOT SCENE WORKFLOW (backward-compatible with Pilot reader) ----
  if (action.startsWith('pilot.')) {
    const sub = action.slice('pilot.'.length);
    const note = cleanText(data.note, 'note', 1200, sub === 'comment' || sub === 'changes-requested');
    const historyEntry = { by: actor, at, action: sub, note, live: seq };
    let row;

    if (sub === 'submit') {
      const scene = cleanText(data.scene, 'scene', 100);
      const kind = cleanText(data.kind, 'type', 30);
      if (!state.pilotScenes.some(s => s.id === scene) || !RIFF_KINDS.has(kind)) {
        throw new RoomError('Choose a valid Pilot scene and pitch type.');
      }
      const id = `riff-room-${seq}`;
      if (state.pilotRiffs.some(r => r.id === id)) throw new RoomError('Duplicate riff ID.', 409);
      row = {
        id,
        scene,
        kind,
        title: cleanText(data.title, 'title', 100),
        idea: cleanText(data.idea, 'idea', 4000),
        later: cleanText(data.later, 'later consequences', 240, false),
        author: actor,
        status: 'proposed',
        source: 'contributions/pilot.json',
        created: at,
        history: [historyEntry],
      };
      state.pilotRiffs.push(row);
      return {
        scope: 'pilot',
        target_id: row.id,
        changed_id: row.id,
        payload: {
          action,
          scene,
          kind,
          title: row.title,
          idea: row.idea,
          later: row.later,
          note,
        },
      };
    }

    const id = cleanText(data.id, 'riff id', 100);
    row = state.pilotRiffs.find(r => r.id === id);
    if (!row) throw new RoomError('Unknown Pilot riff.', 404);

    if (sub === 'comment') {
      // Any contributor+ can comment
    } else if (sub === 'revise') {
      if (row.status !== 'changes-requested' || normalizeLogin(row.author) !== normalizeLogin(actor)) {
        throw new RoomError('Only the original writer can revise a returned pitch.', 403);
      }
      const revised = cleanText(data.idea, 'revised pitch', 4000);
      row.revisionText = revised;
      row.status = 'proposed';
      historyEntry.idea = revised;
    } else if (sub === 'incorporate') {
      if (!isEditor(role)) throw new RoomError('Only editors can incorporate riffs into the Pilot.', 403);
      if (row.status !== 'accepted') throw new RoomError('Accept this riff before incorporating it.');
      const beat = cleanText(data.beat, 'final wording', 4000);
      row.beat = beat;
      row.editor = actor;
      row.status = 'incorporated';
    } else if (REVIEW_STATUSES.has(sub)) {
      if (!isEditor(role)) throw new RoomError('Only editors can change review status.', 403);
      if (row.status === 'incorporated') throw new RoomError('Incorporated riffs are final.');
      if (row.status === sub) throw new RoomError('Riff already has that status.');
      row.status = sub;
    } else {
      throw new RoomError('Unknown Pilot action.');
    }

    (row.history ||= []).push(historyEntry);
    return {
      scope: 'pilot',
      target_id: row.id,
      changed_id: row.id,
      payload: {
        action,
        id: row.id,
        note,
        ...(sub === 'revise' ? { idea: row.revisionText } : {}),
        ...(sub === 'incorporate' ? { beat: row.beat } : {}),
      },
    };
  }

  // ---- 2. ALL 62 EPISODES (Riffs, Reviews, Stage Progression) ----
  if (action === 'episode.stage') {
    if (!isEditor(role)) throw new RoomError('Only editors can change an episode stage.', 403);
    const epId = cleanText(data.episode_id, 'episode', 40);
    const stage = cleanText(data.stage, 'stage', 20).toLowerCase();
    if (!state.episodeIds.has(epId)) throw new RoomError('Unknown episode.', 404);
    if (!EPISODE_STAGES.has(stage)) throw new RoomError('Invalid episode stage.');
    state.episodeStages[epId] = stage;
    return { scope: 'episode', target_id: epId, changed_id: epId, payload: { action, episode_id: epId, stage } };
  }

  if (action.startsWith('episode.')) {
    const sub = action.slice('episode.'.length);
    const epId = cleanText(data.episode_id, 'episode', 40);
    if (!state.episodeIds.has(epId)) throw new RoomError('Unknown episode.', 404);
    const list = (state.episodeRiffs[epId] ||= []);

    if (sub === 'riff') {
      const act = cleanText(data.act || 'General', 'act', 24);
      const kind = cleanText(data.kind, 'type', 30);
      if (!ACTS.has(act)) throw new RoomError('Choose a valid act.');
      if (!RIFF_KINDS.has(kind)) throw new RoomError('Choose a valid riff type.');
      const title = cleanText(data.title, 'title', 100);
      const idea = cleanText(data.idea, 'idea', 4000);
      const later = cleanText(data.later, 'consequences', 240, false);
      const id = `ep-riff-${seq}`;
      const row = {
        id,
        episode_id: epId,
        act,
        kind,
        title,
        idea,
        later,
        author: actor,
        status: 'proposed',
        created: at,
        history: [{ by: actor, at, action: 'submit', note: '', live: seq }],
      };
      list.push(row);
      return {
        scope: 'episode',
        target_id: epId,
        changed_id: id,
        payload: { action, episode_id: epId, act, kind, title, idea, later },
      };
    }

    const id = cleanText(data.id, 'riff id', 80);
    const row = list.find(r => r.id === id);
    if (!row) throw new RoomError('Unknown episode riff.', 404);
    const note = cleanText(data.note, 'note', 1200, sub === 'comment' || sub === 'changes-requested');
    const historyEntry = { by: actor, at, action: sub, note, live: seq };

    if (sub === 'comment') {
      // Contributor+ allowed
    } else if (sub === 'revise') {
      if (row.status !== 'changes-requested' || normalizeLogin(row.author) !== normalizeLogin(actor)) {
        throw new RoomError('Only the original writer can revise a returned pitch.', 403);
      }
      row.revisionText = cleanText(data.idea, 'revised pitch', 4000);
      row.status = 'proposed';
      historyEntry.idea = row.revisionText;
    } else if (sub === 'incorporate') {
      if (!isEditor(role)) throw new RoomError('Only editors can incorporate episode beats.', 403);
      if (row.status !== 'accepted') throw new RoomError('Accept the riff before incorporating it.');
      row.beat = cleanText(data.beat, 'final wording', 4000);
      row.editor = actor;
      row.status = 'incorporated';
    } else if (REVIEW_STATUSES.has(sub)) {
      if (!isEditor(role)) throw new RoomError('Only editors can change review status.', 403);
      if (row.status === 'incorporated') throw new RoomError('Incorporated beats are final.');
      row.status = sub;
    } else {
      throw new RoomError('Unknown episode action.');
    }

    (row.history ||= []).push(historyEntry);
    return {
      scope: 'episode',
      target_id: epId,
      changed_id: id,
      payload: {
        action,
        episode_id: epId,
        id,
        note,
        ...(sub === 'revise' ? { idea: row.revisionText } : {}),
        ...(sub === 'incorporate' ? { beat: row.beat } : {}),
      },
    };
  }

  // ---- 3. SESSIONS ----
  if (action === 'session.create') {
    const title = cleanText(data.title, 'session topic', 120);
    const body = cleanText(data.body, 'session notes', 12000);
    const writersRaw = cleanText(data.writers || actor, 'writers', 200);
    const writers = writersRaw.split(',').map(s => s.trim()).filter(Boolean);
    const episodes = parseEpisodeCodes(data.episodes);
    const date = at.slice(0, 10);
    const id = `session-${seq}`;
    const rel_path = `sessions/${date}-${slugify(title, 'session')}-${seq}.md`;
    const sess = {
      id,
      date,
      title,
      writers: writers.length ? writers : [actor],
      episodes,
      status: 'raw',
      rel_path,
      author: actor,
      created: at,
      body,
    };
    state.sessions.unshift(sess);
    return {
      scope: 'session',
      target_id: id,
      changed_id: id,
      payload: { action, title, writers: writersRaw, episodes, body },
    };
  }

  if (action === 'session.status') {
    if (!isEditor(role)) throw new RoomError('Only editors can change session status.', 403);
    const relPath = cleanText(data.rel_path, 'session', 200);
    const status = cleanText(data.status, 'status', 20).toLowerCase();
    if (!SESSION_STATUSES.has(status)) throw new RoomError('Invalid session status.');
    const sess = state.sessions.find(s => s.rel_path === relPath || s.id === relPath);
    if (!sess) throw new RoomError('Unknown session.', 404);
    sess.status = status;
    return { scope: 'session', target_id: sess.rel_path, changed_id: sess.rel_path, payload: { action, rel_path: sess.rel_path, status } };
  }

  // ---- 4. CANON DECISIONS ----
  if (action === 'decision.create') {
    const title = cleanText(data.title, 'decision title', 140);
    const category = cleanText(data.category || 'Story / Structure', 'category', 40);
    if (!DECISION_CATEGORIES.has(category)) throw new RoomError('Invalid decision category.');
    const body = cleanText(data.body, 'choice & options', 8000);
    const episodes = parseEpisodeCodes(data.episodes);
    // Stored events retain their original ID even as the base decision list changes.
    let id = persistedTargetId;
    if (!id) {
      const maxNumber = state.decisions.reduce((max, decision) => {
        const prefix = decision.id.match(/^(\d+)-/);
        return prefix ? Math.max(max, Number(prefix[1])) : max;
      }, state.decisions.length);
      const num = String(maxNumber + 1).padStart(3, '0');
      id = `${num}-${slugify(title, 'decision')}`;
    }
    const decision = {
      id,
      title,
      category,
      status: 'riffing',
      episodes,
      proposed_by: actor,
      rel_path: `decisions/${id}.md`,
      body,
      notes: [],
      created: at,
    };
    state.decisions.push(decision);
    return {
      scope: 'decision',
      target_id: id,
      changed_id: id,
      payload: { action, title, category, episodes, body },
    };
  }

  if (action === 'decision.comment') {
    const id = cleanText(data.id, 'decision id', 100);
    const note = cleanText(data.note, 'note', 1200);
    const dec = state.decisions.find(d => d.id === id);
    if (!dec) throw new RoomError('Unknown decision.', 404);
    (dec.notes ||= []).push({ by: actor, at, note, live: seq });
    return { scope: 'decision', target_id: id, changed_id: id, payload: { action, id, note } };
  }

  if (action === 'decision.status') {
    if (!isEditor(role)) throw new RoomError('Only editors can lock or change canon decision status.', 403);
    const id = cleanText(data.id, 'decision id', 100);
    const status = cleanText(data.status, 'status', 20).toLowerCase();
    const note = cleanText(data.note, 'decision note', 1200, false);
    if (!DECISION_STATUSES.has(status)) throw new RoomError('Invalid decision status.');
    const dec = state.decisions.find(d => d.id === id);
    if (!dec) throw new RoomError('Unknown decision.', 404);
    dec.status = status;
    (dec.notes ||= []).push({ by: actor, at, note: note || `Status changed to ${status}`, status, live: seq });
    return { scope: 'decision', target_id: id, changed_id: id, payload: { action, id, status, note } };
  }

  // ---- 5. CASTING BOARD ----
  if (action === 'casting.pitch') {
    const character = cleanText(data.character, 'character', 80);
    const pick = cleanText(data.pick, 'actor pick', 200);
    const notes = cleanText(data.notes, 'notes', 600, false);
    const id = `cast-pitch-${seq}`;
    state.castingPitches.unshift({ id, character, pick, notes, by: actor, at, status: 'proposed' });
    return { scope: 'casting', target_id: character, changed_id: id, payload: { action, character, pick, notes } };
  }

  if (action === 'casting.review') {
    if (!isEditor(role)) throw new RoomError('Only editors can update canon casting.', 403);
    const character = cleanText(data.character, 'character', 80);
    const status = cleanText(data.status, 'status', 24);
    if (!CASTING_STATUSES.has(status)) throw new RoomError('Invalid casting status.');
    const picks = cleanText(data.picks, 'picks', 400, false);
    const notes = cleanText(data.notes, 'notes', 600, false);
    // Historical reviews retain the behavior under which their pitch ID was recorded.
    const pitchId = persistedTargetId ? data.pitch_id || '' : cleanText(data.pitch_id, 'pitch id', 100, false);
    const pitch = pitchId ? state.castingPitches.find(p => p.id === pitchId) : undefined;
    if (!persistedTargetId && pitchId && !pitch) throw new RoomError('Unknown casting pitch.', 404);
    if (!persistedTargetId && pitch && pitch.character.toLowerCase() !== character.toLowerCase()) {
      throw new RoomError('Choose a pitch for the character being reviewed.');
    }
    let row = state.casting.find(c => c.character.toLowerCase() === character.toLowerCase());
    if (!row) {
      row = { character, status, picks: picks || '', notes: notes || '', episode_count: 0 };
      state.casting.push(row);
    } else {
      row.status = status;
      if (picks) row.picks = picks;
      if (notes) row.notes = notes;
    }
    if (pitch) pitch.status = 'adopted';
    return {
      scope: 'casting',
      target_id: row.character,
      changed_id: row.character,
      payload: { action, character: row.character, status, picks, notes, pitch_id: pitchId },
    };
  }

  // ---- 6. RUNNING GAGS ----
  if (action === 'gag.pitch') {
    const title = cleanText(data.title, 'gag title', 120);
    const characters = cleanText(data.characters, 'characters', 200);
    const core_bit = cleanText(data.core_bit, 'core bit', 1500);
    const episodes = parseEpisodeCodes(data.episodes);
    const gaps = cleanText(data.gaps, 'open gaps', 400, false);
    const id = `gag-${slugify(title, 'bit')}-${seq}`;
    state.gagPitches.unshift({
      id,
      title,
      characters,
      core_bit,
      episode_codes: episodes,
      gaps,
      by: actor,
      at,
      status: 'proposed',
    });
    return {
      scope: 'gag',
      target_id: id,
      changed_id: id,
      payload: { action, title, characters, core_bit, episodes, gaps },
    };
  }

  if (action === 'gag.adopt') {
    if (!isEditor(role)) throw new RoomError('Only editors can promote running gags to canon.', 403);
    const pitchId = cleanText(data.pitch_id, 'pitch id', 100);
    const status = cleanText(data.status || 'Riffing', 'status', 20);
    if (!GAG_STATUSES.has(status)) throw new RoomError('Invalid gag status.');
    const pitch = state.gagPitches.find(g => g.id === pitchId);
    if (!pitch) throw new RoomError('Unknown gag pitch.', 404);
    pitch.status = 'adopted';
    if (!state.gags.some(g => g.id === pitch.id)) {
      state.gags.push({
        id: pitch.id,
        title: pitch.title,
        status,
        characters: pitch.characters,
        core_bit: pitch.core_bit,
        episode_codes: pitch.episode_codes,
        gaps: pitch.gaps,
      });
    }
    return { scope: 'gag', target_id: pitch.id, changed_id: pitch.id, payload: { action, pitch_id: pitchId, status } };
  }

  // ---- 7. SCRIPTS ----
  if (action === 'script.submit') {
    const title = cleanText(data.title, 'script title', 120);
    const content = cleanText(data.content, 'Fountain script', 24000);
    const filename = `${slugify(title, 'scene')}-${seq}.fountain`;
    const script = {
      filename,
      title,
      rel_path: `parody/scripts/${filename}`,
      review_id: '',
      author: actor,
      created: at,
      content,
    };
    state.scripts.unshift(script);
    return { scope: 'script', target_id: script.rel_path, changed_id: script.rel_path, payload: { action, title, content } };
  }

  if (action === 'script.comment') {
    const relPath = cleanText(data.rel_path, 'script', 200);
    const note = cleanText(data.note, 'note', 1200);
    if (!state.scripts.some(s => s.rel_path === relPath)) throw new RoomError('Unknown script.', 404);
    (state.scriptNotes[relPath] ||= []).push({ by: actor, at, note, live: seq });
    return { scope: 'script', target_id: relPath, changed_id: relPath, payload: { action, rel_path: relPath, note } };
  }

  throw new RoomError(`Unsupported action: ${action}`);
}

export function replayEvents(baseData, events) {
  const state = cloneBaseState(baseData);
  let lastSeq = 0;
  for (const ev of events) {
    applyEvent(state, ev);
    if (ev.seq > lastSeq) lastSeq = ev.seq;
  }
  return { state, lastSeq };
}
