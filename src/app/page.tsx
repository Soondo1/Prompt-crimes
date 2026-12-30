'use client';

import { useState, useSyncExternalStore, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  supabase,
  ensureAnonSession,
  generateCaseCode,
  getStoredNickname,
  setStoredNickname,
} from '@/lib/supabase';

const emptySubscribe = () => () => {};

export default function HomePage() {
  const router = useRouter();
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const [nicknameDraft, setNicknameDraft] = useState<string | null>(null);
  const [caseCode, setCaseCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'create' | 'join' | null>(null);

  const nickname =
    nicknameDraft ?? (isClient ? getStoredNickname() ?? '' : '');

  const handleOpenCase = async () => {
    setError(null);
    const trimmedNickname = nickname.trim();

    if (!trimmedNickname) {
      setError('Enter your detective alias before opening a case.');
      return;
    }

    setBusyAction('create');
    try {
      setStoredNickname(trimmedNickname);
      const { userId } = await ensureAnonSession(trimmedNickname);

      let createdCode: string | null = null;
      let lastInsertError: string | null = null;

      for (let attempt = 0; attempt < 4; attempt += 1) {
        const candidateCode = generateCaseCode();
        const { error: insertError } = await supabase.from('rooms').insert({
          code: candidateCode,
          host_id: userId,
          status: 'lobby',
          player_order: [],
          current_turn: 0,
          turn_offset: 0,
          max_turns: 6,
        });

        if (!insertError) {
          createdCode = candidateCode;
          break;
        }

        // Retry only on unique code collision
        if (insertError.code === '23505') {
          lastInsertError = insertError.message;
          continue;
        }

        throw new Error(insertError.message);
      }

      if (!createdCode) {
        throw new Error(
          lastInsertError ?? 'Could not allocate a unique Case File #. Try again.'
        );
      }

      router.push(`/room/${createdCode}`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to open a new case.';
      setError(message);
      setBusyAction(null);
    }
  };

  const handleJoinHeist = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const trimmedNickname = nickname.trim();
    const normalizedCode = caseCode.trim().toUpperCase();

    if (!trimmedNickname) {
      setError('Enter your detective alias before joining the heist.');
      return;
    }

    if (normalizedCode.length !== 4) {
      setError('Enter a valid 4-letter Case File #.');
      return;
    }

    setBusyAction('join');
    try {
      const { data: existingRoom, error: lookupError } = await supabase
        .from('rooms')
        .select('id, code')
        .eq('code', normalizedCode)
        .maybeSingle();

      if (lookupError) {
        throw new Error(`Could not look up Case File #: ${lookupError.message}`);
      }

      if (!existingRoom) {
        setError(`Case File # ${normalizedCode} not found. Check the code and try again.`);
        setBusyAction(null);
        return;
      }

      setStoredNickname(trimmedNickname);
      await ensureAnonSession(trimmedNickname);
      router.push(`/room/${existingRoom.code}`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to join the heist.';
      setError(message);
      setBusyAction(null);
    }
  };

  return (
    <div className="min-h-screen flex flex-col dossier-grid text-zinc-100">
      {/* Top Crime-Scene Caution Tape Header */}
      <header className="w-full border-b border-zinc-800 bg-zinc-950/90 backdrop-blur-sm">
        <div className="h-3.5 w-full caution-tape border-b border-black" />
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
            <span className="font-mono text-xs font-bold uppercase tracking-[0.22em] text-yellow-400">
              DOSSIER // ACTIVE INVESTIGATION
            </span>
          </div>
          <span className="hidden sm:inline-block font-mono text-[11px] uppercase tracking-widest text-zinc-500">
            POLICE SKETCH UNIT • LIVE MULTIPLAYER
          </span>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 sm:px-6 py-12 sm:py-16">
        <div className="w-full max-w-3xl space-y-8">
          {/* Hero Title Block */}
          <div className="text-center space-y-4">
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-yellow-400 text-black font-mono text-xs font-black uppercase tracking-[0.2em] -rotate-1 shadow-md">
              CRIME SCENE DO NOT CROSS
            </div>

            <div className="relative inline-block">
              <h1 className="text-5xl sm:text-7xl font-black uppercase tracking-tight text-zinc-50 leading-none">
                Prompt Crimes
              </h1>
              <span className="hidden sm:inline-block absolute -top-4 -right-14 px-2 py-0.5 font-mono text-[11px] font-black uppercase tracking-widest text-red-500 border-2 border-red-500 rotate-12 bg-zinc-950/90">
                TOP SECRET
              </span>
            </div>

            <p className="max-w-xl mx-auto text-zinc-400 text-base sm:text-lg leading-relaxed">
              Take turns feeding unhinged details to the police sketch artist.
              Every turn mutates the same drawing until the full chaos hits{' '}
              <span className="text-zinc-200 font-semibold">The Evidence Board</span>.
            </p>
          </div>

          {/* Primary Dossier Card */}
          <section className="relative rounded-sm border border-zinc-800 bg-zinc-900/85 shadow-[0_25px_70px_rgba(0,0,0,0.7)] overflow-hidden">
            {/* Caution accent line */}
            <div className="h-1.5 w-full caution-tape-thin" />

            <div className="p-6 sm:p-8 space-y-7">
              {/* Step 1: Detective Alias */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="detective-alias"
                    className="font-mono text-xs font-bold uppercase tracking-[0.18em] text-yellow-400"
                  >
                    01 // Your Alias
                  </label>
                  <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                    Shown on Evidence Board
                  </span>
                </div>
                <input
                  id="detective-alias"
                  type="text"
                  maxLength={24}
                  value={nickname}
                  onChange={(e) => {
                    setNicknameDraft(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Enter your accomplice name..."
                  autoComplete="nickname"
                  className="w-full rounded-sm bg-zinc-950 border border-zinc-700 px-4 py-3.5 text-base font-medium text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-yellow-400 focus:ring-2 focus:ring-yellow-400/20 transition-colors"
                />
              </div>

              {/* Inline Error Banner */}
              {error && (
                <div
                  role="alert"
                  className="flex items-start justify-between gap-3 rounded-sm border border-red-500/80 bg-red-950/50 px-4 py-3 text-sm text-red-200"
                >
                  <div className="flex items-start gap-2.5">
                    <span className="mt-0.5 font-mono text-xs font-black uppercase tracking-wider text-red-400 border border-red-500 px-1.5 py-0.5 shrink-0">
                      ALERT
                    </span>
                    <p className="leading-snug">{error}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setError(null)}
                    className="font-mono text-xs uppercase text-red-300 hover:text-white shrink-0"
                    aria-label="Dismiss error"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Step 2: Two Action Lanes */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-1">
                {/* Create Case */}
                <div className="flex flex-col justify-between gap-5 rounded-sm border border-zinc-800 bg-zinc-950/80 p-5">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
                        NEW DOSSIER
                      </span>
                      <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-red-500 border border-red-500 px-1.5 py-0.5">
                        HOST
                      </span>
                    </div>
                    <h2 className="text-xl font-black uppercase tracking-tight text-zinc-100">
                      Start a Fresh Sketch
                    </h2>
                    <p className="text-sm text-zinc-400 leading-relaxed">
                      Generate a new 4-letter Case File # and invite your crew to the precinct lobby.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleOpenCase}
                    disabled={busyAction !== null}
                    className="w-full py-3.5 px-5 rounded-sm bg-yellow-400 text-black font-mono font-black uppercase tracking-wider text-sm hover:bg-yellow-300 active:translate-y-0.5 disabled:opacity-60 disabled:cursor-not-allowed transition-all cursor-pointer shadow-lg shadow-yellow-400/10"
                  >
                    {busyAction === 'create' ? 'Opening Case File...' : 'Open a Case'}
                  </button>
                </div>

                {/* Join Existing Case */}
                <form
                  onSubmit={handleJoinHeist}
                  className="flex flex-col justify-between gap-5 rounded-sm border border-zinc-800 bg-zinc-950/80 p-5"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
                        EXISTING DOSSIER
                      </span>
                      <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-yellow-400 border border-yellow-400/60 px-1.5 py-0.5">
                        JOIN
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="case-file-code"
                        className="block font-mono text-xs font-bold uppercase tracking-widest text-zinc-300"
                      >
                        Case File #
                      </label>
                      <input
                        id="case-file-code"
                        type="text"
                        inputMode="text"
                        maxLength={4}
                        value={caseCode}
                        onChange={(e) => {
                          const cleaned = e.target.value
                            .toUpperCase()
                            .replace(/[^A-Z]/g, '')
                            .slice(0, 4);
                          setCaseCode(cleaned);
                          if (error) setError(null);
                        }}
                        placeholder="ABCD"
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                        className="w-full rounded-sm bg-zinc-900 border border-zinc-700 px-4 py-3 font-mono text-2xl font-black uppercase tracking-[0.35em] text-center text-yellow-400 placeholder:text-zinc-700 focus:outline-none focus:border-yellow-400 focus:ring-2 focus:ring-yellow-400/20 transition-colors"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="w-full py-3.5 px-5 rounded-sm bg-zinc-100 text-zinc-950 border-2 border-zinc-100 font-mono font-black uppercase tracking-wider text-sm hover:bg-yellow-400 hover:border-yellow-400 hover:text-black active:translate-y-0.5 disabled:opacity-60 disabled:cursor-not-allowed transition-all cursor-pointer"
                  >
                    {busyAction === 'join' ? 'Checking Case File...' : 'Join the Heist'}
                  </button>
                </form>
              </div>
            </div>
          </section>

          {/* How It Works Micro-Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center sm:text-left">
            <div className="rounded-sm border border-zinc-800/80 bg-zinc-900/40 px-4 py-3">
              <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-yellow-400">
                01. Gather Accomplices
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Share the 4-letter Case File # or direct link to fill the lobby.
              </p>
            </div>
            <div className="rounded-sm border border-zinc-800/80 bg-zinc-900/40 px-4 py-3">
              <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-yellow-400">
                02. Mutate the Sketch
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Each player adds an unhinged twist to the evolving police drawing.
              </p>
            </div>
            <div className="rounded-sm border border-zinc-800/80 bg-zinc-900/40 px-4 py-3">
              <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-red-500">
                03. Reveal the Evidence
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Inspect every stamped Polaroid exhibit side-by-side when the case closes.
              </p>
            </div>
          </div>
        </div>
      </main>

      {/* Bottom Caution Tape */}
      <footer className="h-2.5 w-full caution-tape border-t border-black" />
    </div>
  );
}
