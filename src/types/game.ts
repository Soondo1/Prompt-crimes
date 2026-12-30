export type RoomStatus = 'lobby' | 'playing' | 'finished';

export interface Room {
  id: string;
  code: string;
  host_id: string;
  status: RoomStatus;
  player_order: string[];
  current_turn: number;
  turn_offset: number;
  max_turns: number;
  next_room_code: string | null;
  created_at: string;
}

export interface Turn {
  id: string;
  room_id: string;
  turn_number: number;
  player_name: string;
  prompt: string;
  image_url: string;
  created_at: string;
}

export interface GenerateTurnRequest {
  roomId: string;
  turnNumber: number;
  playerName: string;
  prompt: string;
}

export interface GenerateTurnResponse {
  publicUrl: string;
  turnNumber: number;
  status: 'playing' | 'finished';
}

export interface GenerateTurnError {
  error: string;
}

export interface SketchingBroadcastPayload {
  isSketching: boolean;
  playerName: string | null;
}
