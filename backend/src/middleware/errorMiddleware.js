import multer from "multer";

// Upload errors never reach a controller, so without this Express answers
// with an HTML page that includes a stack trace.
const errorMiddleware = (error, req, res, next) => {
  if (res.headersSent) return next(error);

  if (error instanceof multer.MulterError) {
    const tooLarge = error.code === "LIMIT_FILE_SIZE";

    return res.status(tooLarge ? 413 : 400).json({
      success: false,
      message: tooLarge ? "File must be 50 MB or smaller." : error.message,
    });
  }

  const status = error.status || error.statusCode || 500;

  if (status >= 500) console.error("Unhandled error:", error);

  return res.status(status).json({
    success: false,
    message: status >= 500 ? "Internal server error" : error.message,
  });
};

export default errorMiddleware;
