/**
 * Local singleplayer statistics & Chess.com-style Pairwise Elo persisted in localStorage (works offline).
 */

import { DEFAULT_PLAYER_ELO, clampPlayerElo, skillToElo } from './skill-curriculum.js';

const STATS_KEY = 'skyjo_sp_stats_v1';
const SKILL_KEY = 'skyjo_sp_adaptive_skill_v1';

function defaultStats() {
  return {
    gamesPlayed: 0,
    wins: 0,
    roundsPlayed: 0,
    triplesCleared: 0,
    bestRoundScore: null,
    bestGameScore: null,
    currentStreak: 0,
    bestStreak: 0,
  };
}

export function loadStats() {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return defaultStats();
    return { ...defaultStats(), ...JSON.parse(raw) };
  } catch {
    return defaultStats();
  }
}

function saveStats(stats) {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {}
}

export function recordSingleplayerTriple() {
  const stats = loadStats();
  stats.triplesCleared += 1;
  saveStats(stats);
  return stats;
}

export function recordSingleplayerRound(roundScore) {
  const stats = loadStats();
  stats.roundsPlayed += 1;
  if (stats.bestRoundScore === null || roundScore < stats.bestRoundScore) {
    stats.bestRoundScore = roundScore;
  }
  saveStats(stats);
  return stats;
}

export function recordSingleplayerGame(finalTotalScore, won) {
  const stats = loadStats();
  stats.gamesPlayed += 1;
  if (won) {
    stats.wins += 1;
    stats.currentStreak += 1;
    if (stats.currentStreak > stats.bestStreak) {
      stats.bestStreak = stats.currentStreak;
    }
  } else {
    stats.currentStreak = 0;
  }
  if (stats.bestGameScore === null || finalTotalScore < stats.bestGameScore) {
    stats.bestGameScore = finalTotalScore;
  }
  saveStats(stats);
  return stats;
}

const WIN_GOALS = [1, 3, 5, 10, 25, 50, 100, 250, 500, 1000];

export function nextWinGoal(wins) {
  return WIN_GOALS.find((goal) => goal > wins) ?? null;
}

export function resetStats() {
  const fresh = defaultStats();
  saveStats(fresh);
  return fresh;
}

function defaultEloState() {
  return {
    elo: DEFAULT_PLAYER_ELO,
    gamesRated: 0,
  };
}

export function loadAdaptiveSkillState() {
  try {
    const raw = localStorage.getItem(SKILL_KEY);
    if (!raw) return defaultEloState();
    const parsed = JSON.parse(raw);
    let elo = DEFAULT_PLAYER_ELO;
    if (Number.isFinite(parsed.elo)) {
      elo = clampPlayerElo(parsed.elo);
    } else if (Number.isFinite(parsed.skill)) {
      // Seamless one-time migration from legacy [0, 1] skill scale
      const legacySkill = Math.max(0, Math.min(1, parsed.skill));
      elo = clampPlayerElo(skillToElo(Math.min(1, legacySkill / (2 / 3))));
    }
    const gamesRated = Number.isFinite(parsed.gamesRated) ? Math.max(0, parsed.gamesRated) : 0;
    return { elo, gamesRated };
  } catch {
    return defaultEloState();
  }
}

export function saveAdaptiveSkillState(nextState) {
  const clean = {
    elo: clampPlayerElo(nextState.elo ?? DEFAULT_PLAYER_ELO),
    gamesRated: Math.max(0, Number(nextState.gamesRated) || 0),
  };
  try {
    localStorage.setItem(SKILL_KEY, JSON.stringify(clean));
  } catch {}
  return clean;
}

export function resetAdaptiveSkillState() {
  return saveAdaptiveSkillState(defaultEloState());
}

const SAVED_SP_KEY = 'skyjo_saved_sp_game_v1';

export function saveSavedSingleplayerGame(payload) {
  try {
    if (!payload || !payload.state) return false;
    localStorage.setItem(
      SAVED_SP_KEY,
      JSON.stringify({
        savedAt: Date.now(),
        state: payload.state,
        recordedRound: payload.recordedRound || 0,
      })
    );
    return true;
  } catch {
    return false;
  }
}

export function loadSavedSingleplayerGame() {
  try {
    const raw = localStorage.getItem(SAVED_SP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.state || !Array.isArray(parsed.state.players)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSavedSingleplayerGame() {
  try {
    localStorage.removeItem(SAVED_SP_KEY);
  } catch {}
}

