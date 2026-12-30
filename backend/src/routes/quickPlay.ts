import { Router } from "express";
import { quickPlayController } from "../controllers/quickPlayController";
import { previewLimiter } from "../middleware/previewLimiter";
import { shortLinkLimiter } from "../middleware/shortLinkLimiter";
import { youtubeLimiter, youtubeOneAtATime } from "../middleware/youtubeLimiter";

const router = Router();

router.post("/", shortLinkLimiter, youtubeLimiter, youtubeOneAtATime, (req, res) => quickPlayController.start(req, res));
router.post("/preview", previewLimiter, (req, res) => quickPlayController.preview(req, res));

export default router;
