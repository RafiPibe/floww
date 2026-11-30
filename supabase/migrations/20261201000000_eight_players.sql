-- Rooms take up to 8 players (seats 0 to 7); the engine's MAX_PLAYERS is 8.
alter table public.room_players drop constraint room_players_seat_check;
alter table public.room_players add constraint room_players_seat_check check (seat between 0 and 7);
