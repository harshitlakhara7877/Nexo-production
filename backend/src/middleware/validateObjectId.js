import mongoose from "mongoose";

// Reject malformed ids up front, so they give a clear 400 instead of a
// database cast error. Use as middleware or with router.param("id", ...).
const validateObjectId = (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid ID.",
    });
  }

  next();
};

export default validateObjectId;
