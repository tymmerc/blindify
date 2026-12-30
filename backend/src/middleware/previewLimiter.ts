import rateLimit from "express-rate-limit";
import { ipRateLimitKey } from "../utils/rateLimitKey";

// Un lien neuf par manche ratee, au plus : 20 par minute laisse de la marge
// a une famille derriere la meme adresse, sans ouvrir un relais vers Deezer.
export const previewLimiter = rateLimit({
  windowMs: 60_000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: req => ipRateLimitKey(req.ip),
});
