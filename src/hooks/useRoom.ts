'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  supabase,
  ensureAnonSession,
  generateCaseCode,
  getOrCreateClientId,
} from '@/lib/supabase';
import type {
  GenerateTurnError,
  GenerateTurnRequest,
  GenerateTurnResponse,
  Room,
  SketchingBroadcastPayload,
  Turn,
} from '@/types/game';

interface PresencePayload {
  nickname?: string;
  userId?: string;
  clientId?: string;
  joinedAt?: number;
}

export interface UseRoomResult {
  room: Room | null;
  turns: Turn[];
  accomplices: string[];
  nicknameConflict: boolean;
  activePlayer: string | null;
  isHost: boolean;
  isSketching: boolean;
  sketchingPlayer: string | null;
  loading: boolean;
  error: string | null;
  clearError: () => void;
  updateMaxTurns: (maxTurns: number) => Promise<void>;
  startHeist: () => Promise<void>;
  skipTurn: () => Promise<void>;
  startRematch: () => Promise<string | null>;
  commitCrime: (prompt: string) => Promise<void>;
}

function normalizeRoom(raw: Room): Room {
  return {
    ...raw,
    player_order: Array.isArray(raw.player_order) ? raw.player_order : [],
    turn_offset: typeof raw.turn_offset === 'number' ? raw.turn_offset : 0,
    next_room_code:
      typeof raw.next_room_code === 'string' && raw.next_room_code.trim()
        ? raw.next_room_code.trim().toUpperCase()
        : null,
  };
}

function upsertTurn(prev: Turn[], incoming: Turn): Turn[] {
  const filtered = prev.filter(
    (turn) =>
      turn.id !== incoming.id && turn.turn_number !== incoming.turn_number
  );
  return [...filtered, incoming].sort((a, b) => a.turn_number - b.turn_number);
}

function mergeTurnLists(prev: Turn[], incomingList: Turn[], roomId: string): Turn[] {
  let next = prev.filter((turn) => turn.room_id === roomId);
  for (const item of incomingList) {
    next = upsertTurn(next, item);
  }
  return next;
}

function mergeTurnIfMissing(prev: Turn[], fallback: Turn): Turn[] {
  if (prev.some((turn) => turn.turn_number === fallback.turn_number)) {
    return prev;
  }
  return [...prev, fallback].sort((a, b) => a.turn_number - b.turn_number);
}

function extractPresenceInfo(
  state: Record<string, ReadonlyArray<PresencePayload>>,
  myClientId: string,
  myNickname: string | null
): { accomplices: string[]; nicknameConflict: boolean } {
  const entriesByClient = new Map<
    string,
    { clientId: string; nickname: string; joinedAt: number }
  >();

  for (const [key, entries] of Object.entries(state)) {
    if (!Array.isArray(entries) || entries.length === 0) continue;
    for (const entry of entries) {
      const trackedName =
        typeof entry?.nickname === 'string' ? entry.nickname.trim() : '';
      if (!trackedName) continue;
      const clientId =
        typeof entry?.clientId === 'string' && entry.clientId.trim()
          ? entry.clientId.trim()
          : key.trim();
      const joinedAt =
        typeof entry?.joinedAt === 'number' && Number.isFinite(entry.joinedAt)
          ? entry.joinedAt
          : 0;

      const existing = entriesByClient.get(clientId);
      if (!existing || joinedAt < existing.joinedAt) {
        entriesByClient.set(clientId, {
          clientId,
          nickname: trackedName,
          joinedAt,
        });
      }
    }
  }

  const allEntries = Array.from(entriesByClient.values()).sort((a, b) => {
    if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
    return a.clientId.localeCompare(b.clientId);
  });

  // Deduplicate display list case-insensitively (earliest joiner keeps canonical casing)
  const seenLower = new Set<string>();
  const uniqueNames: string[] = [];
  for (const item of allEntries) {
    const lower = item.nickname.toLowerCase();
    if (!seenLower.has(lower)) {
      seenLower.add(lower);
      uniqueNames.push(item.nickname);
    }
  }
  uniqueNames.sort((a, b) => a.localeCompare(b));

  let nicknameConflict = false;
  if (myNickname) {
    const myLower = myNickname.toLowerCase();
    const sameNameEntries = allEntries.filter(
      (item) => item.nickname.toLowerCase() === myLower
    );
    if (
      sameNameEntries.length > 1 &&
      sameNameEntries[0].clientId !== myClientId
    ) {
      nicknameConflict = true;
    }
  }

  return { accomplices: uniqueNames, nicknameConflict };
}

async function extractFunctionErrorMessage(err: unknown): Promise<string> {
  if (err && typeof err === 'object') {
    const maybeContext = (err as { context?: unknown }).context;
    if (
      maybeContext &&
      typeof maybeContext === 'object' &&
      'json' in maybeContext &&
      typeof (maybeContext as { json: unknown }).json === 'function'
    ) {
      try {
        const responseLike = maybeContext as Response;
        const readable =
          typeof responseLike.clone === 'function'
            ? responseLike.clone()
            : responseLike;
        const body = (await readable.json()) as Partial<GenerateTurnError> & {
          message?: unknown;
        };
        if (typeof body?.error === 'string' && body.error.trim()) {
          return body.error.trim();
        }
        if (typeof body?.message === 'string' && body.message.trim()) {
          return body.message.trim();
        }
      } catch {
        // Fall through to err.message when error response is not JSON
      }
    }

    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) {
      return message.trim();
    }
  }

  return 'The sketch artist dropped their pen. Please try again.';
}

export function useRoom(code: string, nickname: string | null): UseRoomResult {
  const normalizedCode = code.trim().toUpperCase();
  const trimmedNickname = nickname?.trim() || null;

  const [loadedCode, setLoadedCode] = useState<string | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);

  const [authState, setAuthState] = useState<{
    nickname: string | null;
    userId: string | null;
  }>({ nickname: null, userId: null });

  const [presenceState, setPresenceState] = useState<{
    roomId: string | null;
    accomplices: string[];
    nicknameConflict: boolean;
  }>({ roomId: null, accomplices: [], nicknameConflict: false });

  const [sketchState, setSketchState] = useState<{
    roomId: string | null;
    isSketching: boolean;
    sketchingPlayer: string | null;
  }>({ roomId: null, isSketching: false, sketchingPlayer: null });

  const [errorState, setErrorState] = useState<{
    code: string;
    message: string | null;
  }>({ code: normalizedCode, message: null });

  const channelRef = useRef<RealtimeChannel | null>(null);
  const isMountedRef = useRef(true);
  const isSubmittingRef = useRef(false);

  const currentRoom = loadedCode === normalizedCode ? room : null;
  const currentTurns = useMemo(
    () => (loadedCode === normalizedCode ? turns : []),
    [loadedCode, normalizedCode, turns]
  );
  const roomId = currentRoom?.id ?? null;

  const userId =
    trimmedNickname && authState.nickname === trimmedNickname
      ? authState.userId
      : null;

  const accomplices = useMemo(
    () =>
      roomId && presenceState.roomId === roomId
        ? presenceState.accomplices
        : [],
    [roomId, presenceState]
  );

  const nicknameConflict =
    Boolean(roomId) &&
    presenceState.roomId === roomId &&
    presenceState.nicknameConflict;

  const isSketching =
    Boolean(roomId) &&
    sketchState.roomId === roomId &&
    sketchState.isSketching;

  const sketchingPlayer = isSketching ? sketchState.sketchingPlayer : null;

  const roomLoading = Boolean(normalizedCode) && loadedCode !== normalizedCode;
  const authLoading =
    Boolean(trimmedNickname) && authState.nickname !== trimmedNickname;
  const loading = roomLoading || authLoading;

  const error = !normalizedCode
    ? 'Case File # not found'
    : errorState.code === normalizedCode
      ? errorState.message
      : null;

  const roomRef = useRef<Room | null>(currentRoom);
  const turnsRef = useRef<Turn[]>(currentTurns);
  const accomplicesRef = useRef<string[]>(accomplices);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    roomRef.current = currentRoom;
  }, [currentRoom]);

  useEffect(() => {
    turnsRef.current = currentTurns;
  }, [currentTurns]);

  useEffect(() => {
    accomplicesRef.current = accomplices;
  }, [accomplices]);

  const setRoomError = useCallback(
    (message: string | null) => {
      setErrorState({ code: normalizedCode, message });
    },
    [normalizedCode]
  );

  const clearError = useCallback(() => {
    setErrorState({ code: normalizedCode, message: null });
  }, [normalizedCode]);

  // 1. Load initial room and ordered turns by normalized Case File code
  useEffect(() => {
    if (!normalizedCode) {
      return;
    }

    let cancelled = false;

    async function loadRoomAndTurns() {
      try {
        const { data: roomData, error: roomError } = await supabase
          .from('rooms')
          .select('*')
          .eq('code', normalizedCode)
          .maybeSingle();

        if (cancelled) return;

        if (roomError) {
          setRoom(null);
          setTurns([]);
          setErrorState({
            code: normalizedCode,
            message: roomError.message || 'Failed to load Case File.',
          });
          setLoadedCode(normalizedCode);
          return;
        }

        if (!roomData) {
          setRoom(null);
          setTurns([]);
          setErrorState({
            code: normalizedCode,
            message: 'Case File # not found',
          });
          setLoadedCode(normalizedCode);
          return;
        }

        const loadedRoom = normalizeRoom(roomData as Room);

        const { data: turnsData, error: turnsError } = await supabase
          .from('turns')
          .select('*')
          .eq('room_id', loadedRoom.id)
          .order('turn_number', { ascending: true });

        if (cancelled) return;

        setRoom(loadedRoom);

        if (turnsError) {
          setTurns([]);
          setErrorState({
            code: normalizedCode,
            message: turnsError.message || 'Failed to load evidence turns.',
          });
        } else {
          const orderedTurns = mergeTurnLists(
            [],
            (turnsData ?? []) as Turn[],
            loadedRoom.id
          );
          setTurns(orderedTurns);
        }

        setLoadedCode(normalizedCode);
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof Error ? err.message : 'Failed to load Case File.';
        setRoom(null);
        setTurns([]);
        setErrorState({ code: normalizedCode, message });
        setLoadedCode(normalizedCode);
      }
    }

    void loadRoomAndTurns();

    return () => {
      cancelled = true;
    };
  }, [normalizedCode]);

  // 2. Authenticate anonymously only when a non-empty nickname is provided
  useEffect(() => {
    if (!trimmedNickname) {
      return;
    }

    let cancelled = false;

    async function initAnonAuth(activeNickname: string) {
      try {
        const session = await ensureAnonSession(activeNickname);
        if (cancelled) return;
        setAuthState({
          nickname: activeNickname,
          userId: session.userId,
        });
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof Error
            ? err.message
            : 'Failed to authenticate accomplice session.';
        setAuthState({
          nickname: activeNickname,
          userId: null,
        });
        setErrorState({ code: normalizedCode, message });
      }
    }

    void initAnonAuth(trimmedNickname);

    return () => {
      cancelled = true;
    };
  }, [trimmedNickname, normalizedCode]);

  // 3. Subscribe to a SINGLE Realtime channel (presence + postgres_changes + broadcast)
  useEffect(() => {
    if (!roomId || !trimmedNickname || !userId) {
      return;
    }

    let cancelled = false;
    const clientId = getOrCreateClientId();
    const joinedAt = Date.now();
    const channel = supabase.channel(`room:${roomId}`, {
      config: {
        presence: { key: clientId },
        broadcast: { self: true },
      },
    });

    channelRef.current = channel;

    channel
      .on('presence', { event: 'sync' }, () => {
        if (cancelled) return;
        const state = channel.presenceState<PresencePayload>();
        const info = extractPresenceInfo(state, clientId, trimmedNickname);
        setPresenceState({
          roomId,
          accomplices: info.accomplices,
          nicknameConflict: info.nicknameConflict,
        });
      })
      .on<Turn>(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'turns',
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          if (cancelled) return;
          const inserted = payload.new;
          if (inserted && inserted.id) {
            setTurns((prev) => upsertTurn(prev, inserted));
          }
        }
      )
      .on<Room>(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'rooms',
          filter: `id=eq.${roomId}`,
        },
        (payload) => {
          if (cancelled) return;
          const updated = payload.new;
          if (updated && updated.id) {
            setRoom(normalizeRoom(updated));
          }
        }
      )
      .on<SketchingBroadcastPayload>(
        'broadcast',
        { event: 'sketching' },
        (message) => {
          if (cancelled) return;
          const payload = message.payload;
          if (!payload || typeof payload.isSketching !== 'boolean') {
            return;
          }
          setSketchState({
            roomId,
            isSketching: payload.isSketching,
            sketchingPlayer: payload.isSketching
              ? (payload.playerName ?? null)
              : null,
          });
        }
      )
      .subscribe(async (status) => {
        if (cancelled) return;

        if (status === 'SUBSCRIBED') {
          try {
            await channel.track({
              nickname: trimmedNickname,
              userId,
              clientId,
              joinedAt,
            });
          } catch {
            // Ignore transient track errors during teardown
          }

          // Reconcile latest room & turns once subscribed to eliminate any
          // fetch-to-subscribe gap (e.g., while a visitor filled the alias modal)
          try {
            const [roomRes, turnsRes] = await Promise.all([
              supabase
                .from('rooms')
                .select('*')
                .eq('id', roomId)
                .maybeSingle(),
              supabase
                .from('turns')
                .select('*')
                .eq('room_id', roomId)
                .order('turn_number', { ascending: true }),
            ]);

            if (cancelled) return;

            if (!roomRes.error && roomRes.data) {
              setRoom(normalizeRoom(roomRes.data as Room));
            }
            if (!turnsRes.error && Array.isArray(turnsRes.data)) {
              const latestTurns = turnsRes.data as Turn[];
              setTurns((prev) => mergeTurnLists(prev, latestTurns, roomId));
            }
          } catch {
            // Non-fatal background sync
          }
        }
      });

    return () => {
      cancelled = true;
      if (channelRef.current === channel) {
        channelRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [roomId, trimmedNickname, userId]);

  const broadcastSketching = useCallback(
    async (payload: SketchingBroadcastPayload) => {
      const channel = channelRef.current;
      if (!channel) return;
      try {
        await channel.send({
          type: 'broadcast',
          event: 'sketching',
          payload,
        });
      } catch {
        // Never block turn submission or cleanup on transient broadcast failure
      }
    },
    []
  );

  const updateMaxTurns = useCallback(
    async (maxTurns: number) => {
      const activeRoom = roomRef.current;
      if (!activeRoom) {
        setRoomError('Case File is not loaded yet.');
        return;
      }

      if (!Number.isInteger(maxTurns) || maxTurns < 1) {
        setRoomError('Turn count must be a positive whole number.');
        return;
      }

      const previousMaxTurns = activeRoom.max_turns;
      setRoomError(null);
      setRoom((prev) =>
        prev && prev.id === activeRoom.id
          ? { ...prev, max_turns: maxTurns }
          : prev
      );

      const { data, error: updateError } = await supabase
        .from('rooms')
        .update({ max_turns: maxTurns })
        .eq('id', activeRoom.id)
        .select('*')
        .single();

      if (!isMountedRef.current) return;

      if (updateError) {
        setRoom((prev) =>
          prev && prev.id === activeRoom.id
            ? { ...prev, max_turns: previousMaxTurns }
            : prev
        );
        setRoomError(updateError.message || 'Failed to update turn count.');
        return;
      }

      if (data) {
        setRoom(normalizeRoom(data as Room));
      }
    },
    [setRoomError]
  );

  const startHeist = useCallback(async () => {
    const activeRoom = roomRef.current;
    if (!activeRoom) {
      setRoomError('Case File is not loaded yet.');
      return;
    }

    const seenLower = new Set<string>();
    const playerOrder: string[] = [];
    for (const accomplice of accomplicesRef.current) {
      const cleaned = accomplice.trim();
      if (cleaned && !seenLower.has(cleaned.toLowerCase())) {
        seenLower.add(cleaned.toLowerCase());
        playerOrder.push(cleaned);
      }
    }
    if (trimmedNickname && !seenLower.has(trimmedNickname.toLowerCase())) {
      playerOrder.push(trimmedNickname);
    }

    if (playerOrder.length === 0) {
      setRoomError('At least one accomplice is required to start the heist.');
      return;
    }

    setRoomError(null);

    const { data, error: startError } = await supabase
      .from('rooms')
      .update({
        player_order: playerOrder,
        status: 'playing',
        current_turn: 0,
        turn_offset: 0,
      })
      .eq('id', activeRoom.id)
      .select('*')
      .single();

    if (!isMountedRef.current) return;

    if (startError) {
      setRoomError(startError.message || 'Failed to start the heist.');
      return;
    }

    if (data) {
      setRoom(normalizeRoom(data as Room));
    }
  }, [trimmedNickname, setRoomError]);

  const skipTurn = useCallback(async () => {
    const activeRoom = roomRef.current;
    if (!activeRoom || activeRoom.status !== 'playing') {
      return;
    }
    if (activeRoom.player_order.length <= 1) {
      setRoomError('Cannot skip turn when only one accomplice is in the heist.');
      return;
    }

    const previousOffset = activeRoom.turn_offset ?? 0;
    const nextOffset = previousOffset + 1;

    setRoomError(null);
    setRoom((prev) =>
      prev && prev.id === activeRoom.id
        ? { ...prev, turn_offset: nextOffset }
        : prev
    );

    const { data, error: skipError } = await supabase
      .from('rooms')
      .update({ turn_offset: nextOffset })
      .eq('id', activeRoom.id)
      .select('*')
      .single();

    if (!isMountedRef.current) return;

    if (skipError) {
      setRoom((prev) =>
        prev && prev.id === activeRoom.id
          ? { ...prev, turn_offset: previousOffset }
          : prev
      );
      setRoomError(skipError.message || 'Failed to skip turn.');
      return;
    }

    if (data) {
      setRoom(normalizeRoom(data as Room));
    }
  }, [setRoomError]);

  const startRematch = useCallback(async (): Promise<string | null> => {
    const activeRoom = roomRef.current;
    if (!activeRoom) {
      setRoomError('Case File is not loaded yet.');
      return null;
    }

    if (activeRoom.next_room_code) {
      return activeRoom.next_room_code;
    }

    if (!userId) {
      setRoomError('Session not ready. Please try again.');
      return null;
    }

    setRoomError(null);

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
        max_turns: activeRoom.max_turns,
      });

      if (!insertError) {
        createdCode = candidateCode;
        break;
      }

      if (insertError.code === '23505') {
        lastInsertError = insertError.message;
        continue;
      }

      if (isMountedRef.current) {
        setRoomError(insertError.message || 'Failed to open rematch case.');
      }
      return null;
    }

    if (!createdCode) {
      if (isMountedRef.current) {
        setRoomError(
          lastInsertError ?? 'Could not allocate a unique Case File #. Try again.'
        );
      }
      return null;
    }

    const { data: updatedRoom, error: linkError } = await supabase
      .from('rooms')
      .update({ next_room_code: createdCode })
      .eq('id', activeRoom.id)
      .select('*')
      .single();

    if (!isMountedRef.current) return createdCode;

    if (linkError) {
      setRoomError(
        linkError.message || 'Rematch room opened, but failed to notify crew.'
      );
      return createdCode;
    }

    if (updatedRoom) {
      setRoom(normalizeRoom(updatedRoom as Room));
    }

    return createdCode;
  }, [userId, setRoomError]);

  const commitCrime = useCallback(
    async (prompt: string) => {
      const cleanedPrompt = prompt.trim();
      if (!cleanedPrompt) {
        setRoomError('Enter a prompt before committing.');
        return;
      }

      const activeRoom = roomRef.current;
      if (!activeRoom || activeRoom.status !== 'playing') {
        setRoomError('No active heist is currently in progress.');
        return;
      }

      if (!trimmedNickname) {
        setRoomError('Enter an accomplice alias before committing.');
        return;
      }

      if (isSubmittingRef.current) {
        return;
      }

      isSubmittingRef.current = true;
      setRoomError(null);
      setSketchState({
        roomId: activeRoom.id,
        isSketching: true,
        sketchingPlayer: trimmedNickname,
      });

      await broadcastSketching({
        isSketching: true,
        playerName: trimmedNickname,
      });

      try {
        const turnNumber = activeRoom.current_turn;

        const body: GenerateTurnRequest = {
          roomId: activeRoom.id,
          turnNumber,
          playerName: trimmedNickname,
          prompt: cleanedPrompt,
        };

        const { data, error: invokeError } =
          await supabase.functions.invoke<GenerateTurnResponse>(
            'generate-turn',
            { body }
          );

        if (invokeError) {
          const message = await extractFunctionErrorMessage(invokeError);
          // Reconcile room & turns in case a turn-sync conflict occurred
          const [roomRes, turnsRes] = await Promise.all([
            supabase
              .from('rooms')
              .select('*')
              .eq('id', activeRoom.id)
              .maybeSingle(),
            supabase
              .from('turns')
              .select('*')
              .eq('room_id', activeRoom.id)
              .order('turn_number', { ascending: true }),
          ]);
          if (isMountedRef.current) {
            if (!roomRes.error && roomRes.data) {
              setRoom(normalizeRoom(roomRes.data as Room));
            }
            if (!turnsRes.error && Array.isArray(turnsRes.data)) {
              setTurns((prev) =>
                mergeTurnLists(prev, turnsRes.data as Turn[], activeRoom.id)
              );
            }
            setRoomError(message);
          }
          return;
        }

        if (!data || typeof data.publicUrl !== 'string' || !data.publicUrl) {
          const maybeError = (data as unknown as Partial<GenerateTurnError> | null)
            ?.error;
          const message =
            typeof maybeError === 'string' && maybeError.trim()
              ? maybeError.trim()
              : 'The sketch artist returned an empty drawing. Please try again.';
          if (isMountedRef.current) {
            setRoomError(message);
          }
          return;
        }

        if (isMountedRef.current) {
          const completedTurnNumber =
            typeof data.turnNumber === 'number' ? data.turnNumber : turnNumber;

          const fallbackTurn: Turn = {
            id: `optimistic-${activeRoom.id}-${completedTurnNumber}`,
            room_id: activeRoom.id,
            turn_number: completedTurnNumber,
            player_name: trimmedNickname,
            prompt: cleanedPrompt,
            image_url: data.publicUrl,
            created_at: new Date().toISOString(),
          };

          setTurns((prev) => mergeTurnIfMissing(prev, fallbackTurn));

          const nextTurn = completedTurnNumber + 1;
          setRoom((prev) => {
            if (!prev || prev.id !== activeRoom.id) return prev;
            const resolvedStatus =
              data.status === 'finished' || nextTurn >= prev.max_turns
                ? 'finished'
                : prev.status;
            return {
              ...prev,
              current_turn: Math.max(prev.current_turn, nextTurn),
              status: resolvedStatus,
            };
          });
        }
      } catch (err) {
        const message = await extractFunctionErrorMessage(err);
        if (isMountedRef.current) {
          setRoomError(message);
        }
      } finally {
        isSubmittingRef.current = false;
        if (isMountedRef.current) {
          setSketchState({
            roomId: activeRoom.id,
            isSketching: false,
            sketchingPlayer: null,
          });
        }
        await broadcastSketching({
          isSketching: false,
          playerName: null,
        });
      }
    },
    [trimmedNickname, broadcastSketching, setRoomError]
  );

  const activePlayer =
    currentRoom?.status === 'playing' && currentRoom.player_order.length > 0
      ? currentRoom.player_order[
          (currentRoom.current_turn + (currentRoom.turn_offset ?? 0)) %
            currentRoom.player_order.length
        ]
      : null;

  const isHost = Boolean(
    currentRoom && userId && currentRoom.host_id === userId
  );

  return {
    room: currentRoom,
    turns: currentTurns,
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
  };
}
