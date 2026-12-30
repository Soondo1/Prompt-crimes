'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { Turn } from '@/types/game';

interface EvidenceBoardProps {
  turns: Turn[];
  roomCode: string;
  isHost?: boolean;
  nextRoomCode?: string | null;
  onStartRematch?: () => Promise<void>;
  startingRematch?: boolean;
  error?: string | null;
  onClearError?: () => void;
}

function getExhibitLabel(turnNumber: number): string {
  const letter = String.fromCharCode(65 + (turnNumber % 26));
  return `EXHIBIT ${letter}`;
}

export function EvidenceBoard({
  turns,
  roomCode,
  isHost = false,
  nextRoomCode = null,
  onStartRematch,
  startingRematch = false,
  error = null,
  onClearError,
}: EvidenceBoardProps) {
  const sortedTurns = [...turns].sort((a, b) => a.turn_number - b.turn_number);
  const [copiedBoard, setCopiedBoard] = useState(false);
  const [downloadingTurn, setDownloadingTurn] = useState<number | null>(null);

  const handleCopyBoardLink = async () => {
    if (typeof window === 'undefined') return;
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedBoard(true);
      window.setTimeout(() => setCopiedBoard(false), 2000);
    } catch {
      const input = document.createElement('input');
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setCopiedBoard(true);
      window.setTimeout(() => setCopiedBoard(false), 2000);
    }
  };

  const handleDownloadExhibit = async (turn: Turn) => {
    setDownloadingTurn(turn.turn_number);
    const letter = String.fromCharCode(65 + (turn.turn_number % 26));
    const filename = `prompt-crimes-${roomCode}-exhibit-${letter}.png`;

    try {
      const response = await fetch(turn.image_url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);
    } catch {
      window.open(turn.image_url, '_blank', 'noopener,noreferrer');
    } finally {
      setDownloadingTurn(null);
    }
  };

  return (
    <div className="min-h-screen flex flex-col evidence-board-surface text-zinc-100">
      {/* Top Caution Tape Bar */}
      <div className="h-3 w-full caution-tape border-b border-black" />

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
        {/* Live Rematch Notification Banner */}
        {nextRoomCode && (
          <div className="mb-8 rounded-sm border-2 border-yellow-400 bg-yellow-400/15 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-lg shadow-yellow-400/10">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-yellow-400 animate-pulse" />
                <span className="font-mono text-xs font-black uppercase tracking-[0.2em] text-yellow-400">
                  REMATCH OPENED
                </span>
              </div>
              <p className="text-sm sm:text-base text-zinc-100 font-semibold">
                The crew is regrouping in{' '}
                <span className="font-mono font-black text-yellow-400">
                  Case File # {nextRoomCode}
                </span>
                .
              </p>
            </div>
            <Link
              href={`/room/${nextRoomCode}`}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-sm bg-yellow-400 text-black font-mono font-black uppercase tracking-wider text-sm hover:bg-yellow-300 active:translate-y-0.5 transition-all shrink-0"
            >
              Join Rematch →
            </Link>
          </div>
        )}

        {/* Dismissible Error Banner */}
        {error && (
          <div
            role="alert"
            className="mb-8 flex items-start justify-between gap-3 rounded-sm border border-red-500 bg-red-950/60 px-4 py-3 text-sm text-red-100"
          >
            <div className="flex items-start gap-2.5">
              <span className="font-mono text-xs font-black uppercase tracking-wider text-red-400 border border-red-500 px-1.5 py-0.5 shrink-0">
                ERROR
              </span>
              <p>{error}</p>
            </div>
            {onClearError && (
              <button
                type="button"
                onClick={onClearError}
                className="font-mono text-xs uppercase text-red-200 hover:text-white cursor-pointer"
                aria-label="Dismiss error"
              >
                ✕
              </button>
            )}
          </div>
        )}

        {/* Header Dossier Banner */}
        <header className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-8 mb-10 border-b border-zinc-800/90">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center px-2.5 py-1 text-xs font-mono font-bold uppercase tracking-widest text-red-500 border-2 border-red-500 -rotate-2 bg-red-950/30">
                CASE CLOSED
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-mono font-semibold uppercase tracking-widest bg-zinc-900/90 border border-zinc-700 text-zinc-300">
                <span className="text-zinc-500">Case File #</span>
                <span className="text-yellow-400 font-bold">{roomCode}</span>
              </span>
              <span className="text-xs font-mono uppercase tracking-widest text-zinc-400">
                {sortedTurns.length} {sortedTurns.length === 1 ? 'Exhibit' : 'Exhibits'} Logged
              </span>
            </div>

            <h1 className="text-4xl sm:text-5xl font-black uppercase tracking-tight text-zinc-50 drop-shadow-sm">
              The Evidence Board
            </h1>
            <p className="text-sm sm:text-base text-zinc-400 max-w-xl">
              Full forensic timeline of every unhinged addition committed during this heist.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleCopyBoardLink}
              className="inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-sm bg-zinc-900 border border-zinc-700 text-zinc-200 font-mono font-bold uppercase tracking-wider text-xs sm:text-sm hover:border-yellow-400 hover:text-yellow-400 transition-all cursor-pointer"
            >
              {copiedBoard ? 'Link Copied!' : 'Share Board'}
            </button>

            {nextRoomCode ? (
              <Link
                href={`/room/${nextRoomCode}`}
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-sm bg-yellow-400 text-black font-mono font-black uppercase tracking-wider text-sm shadow-lg shadow-yellow-400/15 hover:bg-yellow-300 active:translate-y-0.5 transition-all"
              >
                Join Rematch
              </Link>
            ) : isHost && onStartRematch ? (
              <button
                type="button"
                onClick={onStartRematch}
                disabled={startingRematch}
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-sm bg-yellow-400 text-black font-mono font-black uppercase tracking-wider text-sm shadow-lg shadow-yellow-400/15 hover:bg-yellow-300 active:translate-y-0.5 disabled:opacity-60 disabled:cursor-not-allowed transition-all cursor-pointer"
              >
                {startingRematch ? 'Opening Rematch...' : 'Play Again'}
              </button>
            ) : (
              <Link
                href="/"
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-sm bg-yellow-400 text-black font-mono font-black uppercase tracking-wider text-sm shadow-lg shadow-yellow-400/15 hover:bg-yellow-300 active:translate-y-0.5 transition-all"
              >
                Open New Case
              </Link>
            )}
          </div>
        </header>

        {/* Evidence Polaroid Grid */}
        {sortedTurns.length === 0 ? (
          <div className="rounded-sm border border-zinc-800 bg-zinc-900/80 p-12 text-center">
            <p className="font-mono text-sm uppercase tracking-widest text-zinc-400">
              No exhibits were filed in this case.
            </p>
          </div>
        ) : (
          <section
            aria-label="Case Exhibits"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8 sm:gap-10 pb-8"
          >
            {sortedTurns.map((turn) => {
              const exhibitLabel = getExhibitLabel(turn.turn_number);
              const isDownloading = downloadingTurn === turn.turn_number;

              return (
                <article
                  key={turn.id || `${turn.room_id}-${turn.turn_number}`}
                  className="group relative bg-stone-50 text-zinc-950 p-3.5 pb-5 rounded-[2px] shadow-[0_20px_45px_rgba(0,0,0,0.65)] border border-stone-200 odd:-rotate-1 even:rotate-1 hover:rotate-0 hover:scale-[1.03] hover:z-20 transition-all duration-300"
                >
                  {/* Corkboard red pushpin */}
                  <div
                    aria-hidden="true"
                    className="absolute -top-2.5 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-red-600 border-2 border-red-300 shadow-[0_4px_8px_rgba(0,0,0,0.6)] z-10 flex items-center justify-center"
                  >
                    <div className="w-1.5 h-1.5 rounded-full bg-red-200/80" />
                  </div>

                  {/* Polaroid top bar with bold red EXHIBIT stamp */}
                  <div className="flex items-center justify-between gap-2 mb-2.5 pt-1">
                    <span className="inline-block px-2 py-0.5 font-mono text-xs font-black uppercase tracking-widest text-red-500 border-2 border-red-500 -rotate-2 bg-red-50/70">
                      {exhibitLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDownloadExhibit(turn)}
                      disabled={isDownloading}
                      className="font-mono text-[11px] font-bold uppercase tracking-wider text-zinc-600 hover:text-zinc-950 px-2 py-0.5 rounded-[2px] border border-stone-300 hover:border-zinc-500 bg-white/80 transition-colors cursor-pointer disabled:opacity-50"
                      title={`Download ${exhibitLabel}`}
                    >
                      {isDownloading ? 'Saving...' : 'Save PNG'}
                    </button>
                  </div>

                  {/* Drawing Image Frame */}
                  <div className="relative aspect-square w-full overflow-hidden bg-white border border-stone-300 shadow-inner">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={turn.image_url}
                      alt={`${exhibitLabel} by ${turn.player_name}: ${turn.prompt}`}
                      className="w-full h-full object-contain bg-white"
                      loading="lazy"
                    />
                  </div>

                  {/* Polaroid Chin: Accomplice Name & Prompt */}
                  <div className="mt-4 space-y-1.5 px-1">
                    <div className="flex items-center gap-2">
                      <span className="inline-block w-2 h-2 rounded-full bg-red-500 shrink-0" />
                      <p className="font-mono text-xs font-extrabold uppercase tracking-wider text-zinc-700 truncate">
                        Accomplice: {turn.player_name}
                      </p>
                    </div>
                    <p className="text-sm sm:text-[15px] font-semibold leading-snug text-zinc-900 break-words">
                      &ldquo;{turn.prompt}&rdquo;
                    </p>
                  </div>
                </article>
              );
            })}
          </section>
        )}

        {/* Bottom CTA */}
        <footer className="mt-10 pt-8 border-t border-zinc-800/80 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="font-mono text-xs uppercase tracking-widest text-zinc-500">
            Prompt Crimes Forensic Archive • Case File # {roomCode}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {isHost && onStartRematch && !nextRoomCode && (
              <button
                type="button"
                onClick={onStartRematch}
                disabled={startingRematch}
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-sm bg-yellow-400 text-black font-mono font-black uppercase tracking-wider text-sm hover:bg-yellow-300 active:translate-y-0.5 disabled:opacity-60 transition-all cursor-pointer"
              >
                {startingRematch ? 'Opening Rematch...' : 'Play Again (Same Crew)'}
              </button>
            )}
            <Link
              href="/"
              className={`inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-sm font-mono font-black uppercase tracking-wider text-sm active:translate-y-0.5 transition-all ${
                isHost && onStartRematch && !nextRoomCode
                  ? 'bg-zinc-900 border border-zinc-700 text-zinc-200 hover:border-yellow-400 hover:text-yellow-400'
                  : 'bg-yellow-400 text-black hover:bg-yellow-300'
              }`}
            >
              Open New Case
            </Link>
          </div>
        </footer>
      </main>

      {/* Bottom Caution Tape Bar */}
      <div className="h-3 w-full caution-tape border-t border-black" />
    </div>
  );
}

export default EvidenceBoard;
