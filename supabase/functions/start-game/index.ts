import { serve } from '../_shared/server/http.ts';
import { startGame } from '../_shared/server/game.ts';

serve(startGame);
