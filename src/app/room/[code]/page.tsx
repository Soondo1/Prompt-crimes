'use client';

import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { getStoredNickname, setStoredNickname } from '@/lib/supabase';
import { useRoom } from '@/hooks/useRoom';
import { EvidenceBoard } from '@/components/EvidenceBoard';

const TURN_OPTIONS = [2, 4, 6, 8] as const;
const emptySubscribe = () => () => {};

function getExhibitLetter(turnNumber: number): string {
  return String.fromCharCode(65 + (turnNumber % 26));
}

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export default function RoomPage() {
  const router = useRouter();
  const params = useParams<{ code: string }>();
  const rawCode = Array.isArray(params?.code)
    ? params.code[0] ?? ''
    : params?.code ?? '';
  const normalizedCode = rawCode.trim().toUpperCase();

  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const [submittedAlias, setSubmittedAlias] = useState<string | null>(null);
  const [aliasInput, setAliasInput] = useState('');
  const [aliasError, setAliasError] = useState<string | null>(null);

  const [copiedLink, setCopiedLink] = useState(false);
  const [updatingTurns, setUpdatingTurns] = useState(false);
  const [startingHeist, setStartingHeist] = useState(false);
  const [skippingTurn, setSkippingTurn] = useState(false);
  const [startingRematch, setStartingRematch] = useState(false);
  const [submittingCrime, setSubmittingCrime] = useState(false);
  const [promptDraft, setPromptDraft] = useState<{ turn: number; text: string }>({
    turn: -1,
    text: '',
  });
  const [turnTick, setTurnTick] = useState<{ key: string | null; seconds: number }>({
    key: null,
    seconds: 0,
  });

  const storedNickname = isClient ? getStoredNickname() : null;
  const activeNickname = submittedAlias ?? storedNickname;

  const {
    room,
    turns,
    accomplices,
    nicknameConflict,
    activePlayer,
    isHost,
    isSketching,
    sketchingPlayer,
    loading,
    error,
    clearError,
    updateMaxTurns,
    startHeist,
    skipTurn,
    startRematch,
    commitCrime,
  } = useRoom(normalizedCode, activeNickname);

  const turnKey =
    room?.status === 'playing'
      ? `${room.id}:${room.current_turn}:${room.turn_offset}`
      : null;

  useEffect(() => {
    if (!turnKey || isSketching) return;
    const startedAt = Date.now();
    const intervalId = window.setInterval(() => {
      setTurnTick({
        key: turnKey,
        seconds: Math.floor((Date.now() - startedAt) / 1000),
      });
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [turnKey, isSketching]);

  const turnElapsedSeconds = turnTick.key === turnKey ? turnTick.seconds : 0;

  const currentTurnNumber = room?.current_turn ?? -1;
  const promptInput =
    promptDraft.turn === currentTurnNumber ? promptDraft.text : '';

  const handleAliasSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = aliasInput.trim();
    if (!trimmed) {
      setAliasError('Enter an accomplice alias to access this case file.');
      return;
    }
    const alreadyTaken = accomplices.some(
      (name) => name.toLowerCase() === trimmed.toLowerCase()
    );
    if (alreadyTaken && (!activeNickname || trimmed.toLowerCase() === activeNickname.toLowerCase() || nicknameConflict)) {
      setAliasError(`"${trimmed}" is already taken in this Case File. Pick a different alias.`);
      return;
    }
    setAliasError(null);
    setStoredNickname(trimmed);
    setSubmittedAlias(trimmed);
  };

  const handleCopyLink = async () => {
    if (typeof window === 'undefined') return;
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Fallback copy for restricted clipboard permissions
      const input = document.createElement('input');
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleSelectMaxTurns = async (count: number) => {
    if (!isHost || updatingTurns) return;
    setUpdatingTurns(true);
    try {
      await updateMaxTurns(count);
    } finally {
      setUpdatingTurns(false);
    }
  };

  const handleStartHeist = async () => {
    if (!isHost || startingHeist) return;
    setStartingHeist(true);
    try {
      await startHeist();
    } finally {
      setStartingHeist(false);
    }
  };

  const handleSkipTurn = async () => {
    if (!isHost || skippingTurn || isSketching) return;
    setSkippingTurn(true);
    try {
      await skipTurn();
    } finally {
      setSkippingTurn(false);
    }
  };

  const handleStartRematch = async () => {
    if (!isHost || startingRematch) return;
    setStartingRematch(true);
    try {
      const nextCode = await startRematch();
      if (nextCode) {
        router.push(`/room/${nextCode}`);
      }
    } finally {
      setStartingRematch(false);
    }
  };

  const handleCommitCrime = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = promptInput.trim();
    if (!trimmed || isSketching || submittingCrime) return;

    setSubmittingCrime(true);
    try {
      await commitCrime(trimmed);
    } finally {
      setSubmittingCrime(false);
    }
  };

  // Wait for client hydration before inspecting sessionStorage / showing alias modal
  if (!isClient || (loading && !room)) {
    return (
      <div className="min-h-screen flex flex-col dossier-grid text-zinc-100">
        <div className="h-3 w-full caution-tape border-b border-black" />
        <main className="flex-1 flex flex-col items-center justify-center px-4 text-center space-y-4">
          <div className="w-12 h-12 rounded-full border-2 border-yellow-400/30 border-t-yellow-400 animate-spin" />
          <div className="space-y-1">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.22em] text-yellow-400">
              Case File # {normalizedCode || '----'}
            </p>
            <p className="text-sm text-zinc-400">
              Pulling dossier from precinct archives...
            </p>
          </div>
        </main>
      </div>
    );
  }

  // Case File Not Found state
  if (!room) {
    return (
      <div className="min-h-screen flex flex-col dossier-grid text-zinc-100">
        <div className="h-3 w-full caution-tape border-b border-black" />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="w-full max-w-md rounded-sm border border-zinc-800 bg-zinc-900/90 p-8 text-center space-y-6 shadow-2xl">
            <span className="inline-block px-3 py-1 font-mono text-xs font-black uppercase tracking-widest text-red-500 border-2 border-red-500 -rotate-2">
              FILE MISSING
            </span>
            <div className="space-y-2">
              <h1 className="text-2xl font-black uppercase tracking-tight text-zinc-50">
                Case File # {normalizedCode} Not Found
              </h1>
              <p className="text-sm text-zinc-400">
                {error ?? 'This case file does not exist or has been shredded.'}
              </p>
            </div>
            <Link
              href="/"
              className="inline-flex w-full items-center justify-center px-5 py-3.5 rounded-sm bg-yellow-400 text-black font-mono font-black uppercase tracking-wider text-sm hover:bg-yellow-300 transition-colors"
            >
              Open a Case
            </Link>
          </div>
        </main>
      </div>
    );
  }

  // Inline Crime-Scene Alias Modal for direct-link visitors OR duplicate alias conflicts in lobby
  if (!activeNickname || (room.status === 'lobby' && nicknameConflict)) {
    const isDuplicateConflict = Boolean(activeNickname && nicknameConflict);

    return (
      <div className="min-h-screen flex flex-col dossier-grid text-zinc-100">
        <div className="h-3.5 w-full caution-tape border-b border-black" />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="w-full max-w-md rounded-sm border border-zinc-800 bg-zinc-900/95 shadow-[0_25px_70px_rgba(0,0,0,0.8)] overflow-hidden">
            <div className="bg-yellow-400 text-black px-5 py-2.5 flex items-center justify-between">
              <span className="font-mono text-xs font-black uppercase tracking-[0.2em]">
                {isDuplicateConflict ? 'ALIAS CONFLICT' : 'PRECINCT CHECK-IN'}
              </span>
              <span className="font-mono text-xs font-black uppercase tracking-widest">
                Case File # {room.code}
              </span>
            </div>

            <form onSubmit={handleAliasSubmit} className="p-6 sm:p-8 space-y-6">
              <div className="space-y-2">
                <h1 className="text-2xl font-black uppercase tracking-tight text-zinc-50">
                  {isDuplicateConflict ? 'Pick a Unique Alias' : 'Identify Yourself'}
                </h1>
                <p className="text-sm text-zinc-400 leading-relaxed">
                  {isDuplicateConflict ? (
                    <>
                      Another accomplice in{' '}
                      <span className="font-mono font-bold text-yellow-400">
                        Case File # {room.code}
                      </span>{' '}
                      is already using{' '}
                      <span className="font-mono font-bold text-red-400">
                        {activeNickname}
                      </span>
                      . Choose a different alias so turns stay unambiguous.
                    </>
                  ) : (
                    <>
                      You&apos;ve been summoned to{' '}
                      <span className="font-mono font-bold text-yellow-400">
                        Case File # {room.code}
                      </span>
                      . Choose an alias before stepping into the crime scene.
                    </>
                  )}
                </p>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="direct-alias-input"
                  className="block font-mono text-xs font-bold uppercase tracking-widest text-yellow-400"
                >
                  Accomplice Alias
                </label>
                <input
                  id="direct-alias-input"
                  type="text"
                  autoFocus
                  maxLength={24}
                  value={aliasInput}
                  onChange={(e) => {
                    setAliasInput(e.target.value);
                    if (aliasError) setAliasError(null);
                  }}
                  placeholder="e.g. Detective Chaos"
                  className="w-full rounded-sm bg-zinc-950 border border-zinc-700 px-4 py-3.5 text-base font-medium text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-yellow-400 focus:ring-2 focus:ring-yellow-400/20 transition-colors"
                />
                {aliasError && (
                  <p className="text-xs font-mono text-red-400">{aliasError}</p>
                )}
              </div>

              <button
                type="submit"
                className="w-full py-3.5 px-5 rounded-sm bg-yellow-400 text-black font-mono font-black uppercase tracking-wider text-sm hover:bg-yellow-300 active:translate-y-0.5 transition-all cursor-pointer"
              >
                {isDuplicateConflict ? 'Use New Alias' : 'Join the Heist'}
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  // Finished state -> The Evidence Board
  if (room.status === 'finished') {
    return (
      <EvidenceBoard
        turns={turns}
        roomCode={room.code}
        isHost={isHost}
        nextRoomCode={room.next_room_code}
        onStartRematch={handleStartRematch}
        startingRematch={startingRematch}
        error={error}
        onClearError={clearError}
      />
    );
  }

  // Shared Lobby State
  if (room.status === 'lobby') {
    const displayedAccomplices =
      accomplices.length > 0 ? accomplices : [activeNickname];

    return (
      <div className="min-h-screen flex flex-col dossier-grid text-zinc-100">
        {/* Top Bar */}
        <header className="w-full border-b border-zinc-800 bg-zinc-950/90 backdrop-blur-sm">
          <div className="h-3 w-full caution-tape border-b border-black" />
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
            <Link
              href="/"
              className="font-black uppercase tracking-tight text-lg text-zinc-100 hover:text-yellow-400 transition-colors"
            >
              Prompt Crimes
            </Link>
            <div className="flex items-center gap-2 font-mono text-xs">
              <span className="text-zinc-500 uppercase hidden sm:inline">Alias:</span>
              <span className="px-2.5 py-1 rounded-sm bg-zinc-900 border border-zinc-700 text-yellow-400 font-bold">
                {activeNickname}
              </span>
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-6">
          {/* Dismissible Error Banner */}
          {error && (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-sm border border-red-500 bg-red-950/50 px-4 py-3 text-sm text-red-100"
            >
              <div className="flex items-start gap-2.5">
                <span className="font-mono text-xs font-black uppercase tracking-wider text-red-400 border border-red-500 px-1.5 py-0.5 shrink-0">
                  ERROR
                </span>
                <p>{error}</p>
              </div>
              <button
                type="button"
                onClick={clearError}
                className="font-mono text-xs uppercase text-red-300 hover:text-white cursor-pointer"
                aria-label="Dismiss error"
              >
                ✕
              </button>
            </div>
          )}

          {/* Case File # Hero Card */}
          <section className="rounded-sm border border-zinc-800 bg-zinc-900/90 overflow-hidden shadow-2xl">
            <div className="bg-zinc-950/80 border-b border-zinc-800 px-6 py-3 flex items-center justify-between">
              <span className="font-mono text-xs font-bold uppercase tracking-[0.2em] text-zinc-400">
                STAGING LOBBY // OPEN DOSSIER
              </span>
              <span className="font-mono text-[11px] font-black uppercase tracking-widest text-red-500 border border-red-500 px-2 py-0.5">
                PENDING HEIST
              </span>
            </div>

            <div className="p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div className="space-y-1.5">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.2em] text-yellow-400">
                  Case File #
                </p>
                <div className="font-mono text-5xl sm:text-6xl font-black tracking-[0.28em] text-zinc-50 select-all">
                  {room.code}
                </div>
                <p className="text-xs text-zinc-400">
                  Share this code or invite link so your crew can enter the room.
                </p>
              </div>

              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-sm bg-yellow-400 text-black font-mono font-black uppercase tracking-wider text-xs sm:text-sm hover:bg-yellow-300 active:translate-y-0.5 transition-all cursor-pointer shrink-0 min-w-[164px]"
              >
                {copiedLink ? 'Copied!' : 'Copy Link'}
              </button>
            </div>
          </section>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-6">
            {/* The Accomplices Presence List */}
            <section className="md:col-span-3 rounded-sm border border-zinc-800 bg-zinc-900/85 p-6 space-y-5">
              <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-3">
                <h2 className="text-lg font-black uppercase tracking-tight text-zinc-100">
                  The Accomplices
                </h2>
                <span className="font-mono text-xs font-bold uppercase tracking-widest px-2.5 py-1 rounded-sm bg-zinc-950 border border-zinc-700 text-yellow-400">
                  {accomplices.length} ONLINE
                </span>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {displayedAccomplices.map((player) => {
                  const isMe = player === activeNickname;
                  const showHostBadge = isHost && isMe;

                  return (
                    <div
                      key={player}
                      className={`inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-sm border font-mono text-sm transition-colors ${
                        showHostBadge
                          ? 'bg-yellow-400/10 border-yellow-400/70 text-yellow-200'
                          : isMe
                          ? 'bg-zinc-800 border-zinc-600 text-zinc-100'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-200'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] shrink-0"
                        aria-hidden="true"
                      />
                      <span className="font-bold tracking-tight">{player}</span>
                      {showHostBadge && (
                        <span className="px-1.5 py-0.5 text-[10px] font-black uppercase tracking-widest bg-yellow-400 text-black rounded-[2px]">
                          HOST
                        </span>
                      )}
                      {isMe && !showHostBadge && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-widest bg-zinc-700 text-zinc-200 rounded-[2px]">
                          YOU
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {accomplices.length === 0 && (
                <p className="font-mono text-xs text-zinc-500">
                  Connecting to live precinct radio...
                </p>
              )}
            </section>

            {/* Case Settings & Start Heist */}
            <section className="md:col-span-2 rounded-sm border border-zinc-800 bg-zinc-900/85 p-6 flex flex-col justify-between gap-6">
              <div className="space-y-4">
                <div className="border-b border-zinc-800 pb-3">
                  <h2 className="text-lg font-black uppercase tracking-tight text-zinc-100">
                    Case Brief
                  </h2>
                </div>

                {isHost ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold uppercase tracking-widest text-zinc-400">
                        Total Exhibits
                      </span>
                      <span className="font-mono text-xs font-bold text-yellow-400">
                        {room.max_turns} TURNS
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      {TURN_OPTIONS.map((count) => {
                        const selected = room.max_turns === count;
                        return (
                          <button
                            key={count}
                            type="button"
                            disabled={updatingTurns}
                            onClick={() => handleSelectMaxTurns(count)}
                            className={`py-2.5 rounded-sm font-mono text-sm font-black transition-all cursor-pointer border ${
                              selected
                                ? 'bg-yellow-400 text-black border-yellow-400 shadow-md shadow-yellow-400/15'
                                : 'bg-zinc-950 text-zinc-300 border-zinc-700 hover:border-yellow-400/60 hover:text-yellow-300'
                            } disabled:opacity-60`}
                          >
                            {count}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs text-zinc-500">
                      Each turn adds a new stamped Polaroid exhibit to the final board.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-sm bg-zinc-950 border border-zinc-800 p-4 space-y-1">
                    <p className="font-mono text-[11px] uppercase tracking-widest text-zinc-500">
                      Configured Exhibits
                    </p>
                    <p className="font-mono text-2xl font-black text-yellow-400">
                      {room.max_turns} TURNS
                    </p>
                  </div>
                )}
              </div>

              {isHost ? (
                <button
                  type="button"
                  onClick={handleStartHeist}
                  disabled={startingHeist}
                  className="w-full py-4 px-5 rounded-sm bg-yellow-400 text-black font-mono font-black uppercase tracking-wider text-sm hover:bg-yellow-300 active:translate-y-0.5 disabled:opacity-60 disabled:cursor-not-allowed transition-all cursor-pointer shadow-lg shadow-yellow-400/15"
                >
                  {startingHeist ? 'Launching Heist...' : 'Start Heist'}
                </button>
              ) : (
                <div className="rounded-sm border border-yellow-400/40 bg-yellow-400/10 p-4 text-center space-y-1">
                  <p className="font-mono text-xs font-black uppercase tracking-widest text-yellow-400">
                    STANDBY
                  </p>
                  <p className="text-xs text-zinc-300">
                    Waiting for the host to start the heist...
                  </p>
                </div>
              )}
            </section>
          </div>
        </main>
      </div>
    );
  }

  // Playing State
  const latestTurn = turns.length > 0 ? turns[turns.length - 1] : null;
  const isMyTurn = Boolean(activePlayer && activeNickname === activePlayer);
  const exhibitDisplayNumber = Math.min(room.current_turn + 1, room.max_turns);
  const isActivePlayerOnline =
    !activePlayer || accomplices.length === 0 || accomplices.includes(activePlayer);
  const canHostSkip =
    isHost && room.player_order.length > 1 && !isSketching && !submittingCrime;
  const isTurnStalled = !isActivePlayerOnline || turnElapsedSeconds >= 60;

  return (
    <div className="min-h-screen flex flex-col dossier-grid text-zinc-100">
      {/* Top Playing Header */}
      <header className="w-full border-b border-zinc-800 bg-zinc-950/95 backdrop-blur-sm sticky top-0 z-30">
        <div className="h-2.5 w-full caution-tape border-b border-black" />
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="font-black uppercase tracking-tight text-base sm:text-lg text-zinc-100 hover:text-yellow-400 transition-colors"
            >
              Prompt Crimes
            </Link>
            <span className="text-zinc-700">/</span>
            <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-widest bg-zinc-900 border border-zinc-700 px-2.5 py-1 rounded-sm">
              <span className="text-zinc-400">Case File #</span>
              <span className="font-black text-yellow-400">{room.code}</span>
            </span>
          </div>

          <div className="flex items-center gap-3">
            <span className="px-2.5 py-1 font-mono text-xs font-black uppercase tracking-widest text-red-500 border-2 border-red-500 bg-red-950/30">
              EXHIBIT {exhibitDisplayNumber} OF {room.max_turns}
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Turn-Order Bar */}
        <section
          aria-label="Turn Order"
          className="rounded-sm border border-zinc-800 bg-zinc-900/80 px-4 py-3 flex flex-wrap items-center gap-2.5"
        >
          <span className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-zinc-400 mr-1">
            The Accomplices:
          </span>
          {room.player_order.map((player, index) => {
            const isActive = player === activePlayer;
            const isMe = player === activeNickname;
            const isOnline = accomplices.includes(player);

            return (
              <div
                key={`${player}-${index}`}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-sm font-mono text-xs font-bold transition-all border ${
                  isActive
                    ? 'bg-yellow-400 text-black border-yellow-300 shadow-md shadow-yellow-400/20 scale-[1.03]'
                    : 'bg-zinc-950 text-zinc-300 border-zinc-800'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    isActive
                      ? isOnline || accomplices.length === 0
                        ? 'bg-red-600 animate-pulse'
                        : 'bg-zinc-700'
                      : isOnline
                      ? 'bg-emerald-400'
                      : 'bg-zinc-600'
                  }`}
                />
                <span>{player}</span>
                {isMe && (
                  <span
                    className={`text-[10px] uppercase px-1 rounded-[2px] ${
                      isActive
                        ? 'bg-black/15 text-black'
                        : 'bg-zinc-800 text-zinc-400'
                    }`}
                  >
                    YOU
                  </span>
                )}
                {accomplices.length > 0 && !isOnline && (
                  <span
                    className={`text-[10px] uppercase px-1 rounded-[2px] ${
                      isActive
                        ? 'bg-red-600 text-white'
                        : 'bg-zinc-900 text-zinc-500 border border-zinc-700'
                    }`}
                  >
                    OFFLINE
                  </span>
                )}
              </div>
            );
          })}
        </section>

        {/* Dismissible Error Banner (never locks UI) */}
        {error && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-sm border border-red-500 bg-red-950/60 px-4 py-3 text-sm text-red-100 shadow-lg"
          >
            <div className="flex items-start gap-2.5">
              <span className="font-mono text-xs font-black uppercase tracking-wider text-red-400 border border-red-500 px-1.5 py-0.5 shrink-0">
                SKETCH ERROR
              </span>
              <p className="leading-snug">{error}</p>
            </div>
            <button
              type="button"
              onClick={clearError}
              className="font-mono text-xs font-bold uppercase text-red-200 hover:text-white px-2 py-0.5 border border-red-500/40 rounded-sm cursor-pointer shrink-0"
              aria-label="Dismiss error"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Main Workspace: Sketch Canvas + Prompt Controls & Ticker */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Main Sketch Canvas */}
          <section className="lg:col-span-7 space-y-4">
            <div className="relative rounded-sm bg-zinc-900 border border-zinc-800 p-3 sm:p-5 shadow-[0_24px_60px_rgba(0,0,0,0.7)]">
              {/* Top canvas metadata strip */}
              <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-zinc-800 font-mono text-xs">
                <span className="text-zinc-400 uppercase tracking-wider">
                  {latestTurn
                    ? `LATEST: EXHIBIT ${getExhibitLetter(latestTurn.turn_number)}`
                    : 'EXHIBIT A // BLANK SKETCHPAD'}
                </span>
                {latestTurn ? (
                  <span className="text-yellow-400 font-bold truncate max-w-[55%]">
                    Last crime by {latestTurn.player_name}
                  </span>
                ) : (
                  <span className="text-zinc-500 uppercase">Turn 1</span>
                )}
              </div>

              {/* White Paper Sketch Frame */}
              <div className="relative aspect-square w-full overflow-hidden rounded-[2px] border-4 border-stone-200 shadow-inner sketchpad-paper">
                {latestTurn ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={latestTurn.image_url}
                      alt={`Exhibit ${getExhibitLetter(latestTurn.turn_number)}: ${latestTurn.prompt}`}
                      className="w-full h-full object-contain bg-white"
                    />
                    <div className="absolute top-3 left-3 px-2 py-0.5 bg-white/90 font-mono text-[11px] font-black uppercase tracking-widest text-red-500 border-2 border-red-500 -rotate-2 shadow-sm">
                      EXHIBIT {getExhibitLetter(latestTurn.turn_number)}
                    </div>
                  </>
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center text-zinc-700 relative">
                    {/* Forensic corner crosshairs */}
                    <div className="absolute top-4 left-4 w-5 h-5 border-t-2 border-l-2 border-zinc-400/70" />
                    <div className="absolute top-4 right-4 w-5 h-5 border-t-2 border-r-2 border-zinc-400/70" />
                    <div className="absolute bottom-4 left-4 w-5 h-5 border-b-2 border-l-2 border-zinc-400/70" />
                    <div className="absolute bottom-4 right-4 w-5 h-5 border-b-2 border-r-2 border-zinc-400/70" />

                    <span className="px-3 py-1 font-mono text-xs font-black uppercase tracking-widest text-red-500 border-2 border-red-500 -rotate-3 mb-4">
                      AWAITING FIRST CRIME
                    </span>
                    <p className="font-mono text-sm font-bold uppercase tracking-wider text-zinc-800">
                      Police Forensic Sketchpad
                    </p>
                    <p className="mt-2 text-xs text-zinc-500 max-w-xs leading-relaxed">
                      The canvas is spotless. Whoever commits Exhibit A sets the scene for the entire heist.
                    </p>
                  </div>
                )}

                {/* Animated Broadcast Loading Overlay */}
                {isSketching && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="absolute inset-0 z-20 bg-zinc-950/85 backdrop-blur-[3px] flex flex-col items-center justify-center p-6 text-center overflow-hidden"
                  >
                    {/* Animated scanning beam */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-transparent via-yellow-400/20 to-transparent animate-sketch-scan pointer-events-none"
                    />

                    <div className="relative z-10 max-w-sm space-y-4">
                      <div className="mx-auto w-14 h-14 rounded-full border-4 border-yellow-400/25 border-t-yellow-400 animate-spin" />
                      <div className="space-y-1.5">
                        <span className="inline-block px-2.5 py-0.5 bg-yellow-400 text-black font-mono text-[10px] font-black uppercase tracking-[0.2em]">
                          IN PROGRESS
                        </span>
                        <p className="text-xl sm:text-2xl font-black uppercase tracking-tight text-zinc-50">
                          Police sketch artist is working...
                        </p>
                        {sketchingPlayer && (
                          <p className="font-mono text-xs uppercase tracking-widest text-yellow-400">
                            Illustrating {sketchingPlayer}&apos;s crime
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Right Column: Prompt Controls + Past-Prompt Ticker */}
          <section className="lg:col-span-5 space-y-5">
            {/* Active-Player Prompt Card */}
            <div className="rounded-sm border border-zinc-800 bg-zinc-900/90 overflow-hidden shadow-xl">
              <div
                className={`px-5 py-3 border-b flex items-center justify-between gap-2 ${
                  isMyTurn
                    ? 'bg-yellow-400 text-black border-yellow-500'
                    : 'bg-zinc-950 text-zinc-300 border-zinc-800'
                }`}
              >
                <span className="font-mono text-xs font-black uppercase tracking-[0.18em]">
                  {isMyTurn ? 'YOUR TURN ON THE STAND' : 'WITNESS TESTIMONY'}
                </span>
                <div className="flex items-center gap-2.5 font-mono text-[11px] font-bold uppercase">
                  {!isSketching && (
                    <span
                      className={`px-1.5 py-0.5 rounded-[2px] ${
                        isMyTurn
                          ? 'bg-black/15 text-black'
                          : isTurnStalled
                          ? 'bg-red-950 text-red-300 border border-red-500/60'
                          : 'bg-zinc-900 text-zinc-400 border border-zinc-800'
                      }`}
                    >
                      {formatElapsed(turnElapsedSeconds)}
                    </span>
                  )}
                  <span>EXHIBIT {getExhibitLetter(room.current_turn)}</span>
                </div>
              </div>

              <div className="p-5">
                {isMyTurn ? (
                  <form onSubmit={handleCommitCrime} className="space-y-4">
                    <div className="space-y-2">
                      <label
                        htmlFor="crime-prompt-input"
                        className="block font-mono text-xs uppercase tracking-widest text-zinc-400"
                      >
                        Describe your addition to the sketch
                      </label>
                      <textarea
                        id="crime-prompt-input"
                        rows={3}
                        maxLength={220}
                        value={promptInput}
                        disabled={isSketching || submittingCrime}
                        onChange={(e) => {
                          setPromptDraft({
                            turn: currentTurnNumber,
                            text: e.target.value,
                          });
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            if (
                              promptInput.trim() &&
                              !isSketching &&
                              !submittingCrime
                            ) {
                              void handleCommitCrime(
                                e as unknown as FormEvent<HTMLFormElement>
                              );
                            }
                          }
                        }}
                        placeholder="Add something unhinged..."
                        className="w-full rounded-sm bg-zinc-950 border border-zinc-700 px-4 py-3 text-base text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-yellow-400 focus:ring-2 focus:ring-yellow-400/20 disabled:opacity-50 resize-none transition-colors"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-[11px] text-zinc-500">
                          {promptInput.trim().length}/220
                        </span>
                        {canHostSkip && (
                          <button
                            type="button"
                            onClick={handleSkipTurn}
                            disabled={skippingTurn}
                            className="font-mono text-[11px] font-bold uppercase tracking-wider text-zinc-400 hover:text-yellow-400 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {skippingTurn ? 'Passing...' : 'Pass Turn'}
                          </button>
                        )}
                      </div>
                      <button
                        type="submit"
                        disabled={
                          !promptInput.trim() || isSketching || submittingCrime
                        }
                        className="px-7 py-3 rounded-sm bg-yellow-400 text-black font-mono font-black uppercase tracking-wider text-sm hover:bg-yellow-300 active:translate-y-0.5 disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer shadow-lg shadow-yellow-400/15"
                      >
                        {isSketching || submittingCrime ? 'Sketching...' : 'Commit'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="py-5 text-center space-y-3">
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-sm bg-zinc-950 border border-zinc-800 font-mono text-xs text-yellow-400 font-bold uppercase tracking-wider">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          isActivePlayerOnline
                            ? 'bg-yellow-400 animate-pulse'
                            : 'bg-red-500'
                        }`}
                      />
                      ACTIVE ACCOMPLICE: {activePlayer ?? 'WAITING...'}
                    </div>
                    <p className="text-sm text-zinc-400">
                      {isSketching
                        ? 'Police sketch artist is working...'
                        : !isActivePlayerOnline
                        ? `${activePlayer} appears to have left the room.`
                        : `Waiting for ${activePlayer ?? 'the active player'} to commit Exhibit ${getExhibitLetter(room.current_turn)}.`}
                    </p>
                    {canHostSkip && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={handleSkipTurn}
                          disabled={skippingTurn}
                          className={`px-4 py-2 rounded-sm font-mono text-xs font-black uppercase tracking-wider transition-all cursor-pointer disabled:opacity-50 ${
                            isTurnStalled
                              ? 'bg-red-600 text-white hover:bg-red-500 shadow-md shadow-red-600/20'
                              : 'bg-zinc-950 text-zinc-300 border border-zinc-700 hover:border-yellow-400 hover:text-yellow-400'
                          }`}
                        >
                          {skippingTurn
                            ? 'Skipping...'
                            : `Skip ${activePlayer ?? 'Player'}'s Turn`}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Past-Prompt Ticker / Crime Log */}
            <div className="rounded-sm border border-zinc-800 bg-zinc-900/80 p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
                <h2 className="font-mono text-xs font-black uppercase tracking-[0.18em] text-zinc-300">
                  Case Log // Past Prompts
                </h2>
                <span className="font-mono text-[11px] text-zinc-500">
                  {turns.length} FILED
                </span>
              </div>

              {turns.length === 0 ? (
                <p className="font-mono text-xs text-zinc-500 py-2">
                  No crimes logged yet. Exhibit A is up first.
                </p>
              ) : (
                <ol className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                  {turns.map((turn) => (
                    <li
                      key={turn.id || `${turn.room_id}-${turn.turn_number}`}
                      className="rounded-sm bg-zinc-950/90 border border-zinc-800/90 px-3.5 py-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="font-black uppercase tracking-widest text-red-500">
                          EXHIBIT {getExhibitLetter(turn.turn_number)}
                        </span>
                        <span className="text-zinc-400 font-semibold truncate">
                          {turn.player_name}
                        </span>
                      </div>
                      <p className="text-sm text-zinc-200 leading-snug break-words">
                        &ldquo;{turn.prompt}&rdquo;
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
