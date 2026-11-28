import { serve } from '../_shared/server/http.ts';
import { createRoom } from '../_shared/server/lobby.ts';

serve(createRoom);
