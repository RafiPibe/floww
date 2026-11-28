import { serve } from '../_shared/server/http.ts';
import { joinRoom } from '../_shared/server/lobby.ts';

serve(joinRoom);
