import type { RequestHandler } from "express";
import { readAccessToken } from "../services/tokens.js";
import { User } from "../models/User.js";

export const authenticate: RequestHandler = async (_req, res, next) => {
  try {
    const authorization = _req.header("authorization");

    if (!authorization?.startsWith("Bearer ")) {
      res.status(401).json({
        error: "Authentication required."
      });
      return;
    }

    const token = authorization.slice(7).trim();
    const userId = readAccessToken(token);

    if (!userId) {
      res.status(401).json({
        error: "Invalid or expired access token."
      });
      return;
    }

    const user = await User.findById(userId).select("_id is_active");

    if (!user || !user.is_active) {
      res.status(401).json({
        error: "User account is unavailable."
      });
      return;
    }

    res.locals.userId = user._id.toString();
    next();
  } catch (error) {
    next(error);
  }
};
