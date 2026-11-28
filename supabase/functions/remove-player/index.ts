import { serve } from '../_shared/server/http.ts';
import { removeGonePlayer } from '../_shared/server/membership.ts';

serve(removeGonePlayer);
