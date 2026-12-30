import { Router } from "express";
import { gamesController } from "../controllers/gamesController";
import { previewLimiter } from "../middleware/previewLimiter";

const router = Router();

router.post("/solo", gamesController.startSoloGame);
router.post("/solo/start", gamesController.startSoloGame); // legacy alias
router.post("/solo/complete", gamesController.recordSoloResult);
router.post("/solo/preview", previewLimiter, gamesController.refreshSoloPreview);
router.get("/history", gamesController.history);

export default router;
