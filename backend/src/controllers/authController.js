import bcrypt from "bcrypt";
import User from "../models/User.js";
import jwt from "jsonwebtoken";

const MIN_PASSWORD_LENGTH = 6;

// Usernames appear in URLs such as /profile/:username.
const USERNAME_PATTERN = /^[a-z0-9._-]{1,30}$/;

// These would collide with real routes (/profile/edit, /user/me, ...).
const RESERVED_USERNAMES = new Set([
  "edit",
  "me",
  "search",
  "suggested",
  "share-suggestions",
  "blocked",
]);

const isText = (value) => typeof value === "string" && value.trim() !== "";

export const register = async (req, res) => {
  try {
    const { username, email, password, name } = req.body ?? {};

    if (!isText(username) || !isText(email) || !isText(password)) {
      return res.status(400).json({
        message: "All field are required",
        success: false
      })
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
        success: false
      })
    }

    const normalizedEmail = email.trim().toLowerCase();
    // The schema stores usernames in lowercase, so compare in lowercase too.
    const normalizedUsername = username.trim().toLowerCase();

    if (
      !USERNAME_PATTERN.test(normalizedUsername) ||
      RESERVED_USERNAMES.has(normalizedUsername)
    ) {
      return res.status(400).json({
        message: "Username can use letters, numbers, dots, dashes and underscores (up to 30), and can't be a reserved word.",
        success: false
      })
    }

    const ExistingUser = await User.findOne({
      $or: [{ email:normalizedEmail }, { username:normalizedUsername }],
    });

    if (ExistingUser) {
      return res.status(400).json({
        message: "User already exist",
        success: false
      })
    }

    

    const hashedPassword = await bcrypt.hash(password, 13);

    const user = await User.create({
      username:normalizedUsername,
      email:normalizedEmail,
      password: hashedPassword,
      ...(isText(name) && { name: name.trim() }),
    })

    const token = jwt.sign({ userId: user._id }, process.env.JWT_SECRET, { expiresIn: "7d" });

    res.cookie("token", token, {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: 'strict', maxAge: 7 * 24 * 60 * 60 * 1000
    });

    return res.status(200).json({
      message: "Account created successfully",
      success: true,
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        name: user.name,
      }
    });

  } catch (error) {
    // Two sign-ups at the same moment can both pass the check above.
    if (error.code === 11000) {
      return res.status(400).json({
        message: "User already exist",
        success: false,
      });
    }

    console.log(error.message);
    return res.status(500).json({
    success: false,
    message: "Internal server error",
  });
  }
}

export const login = async (req, res) => {
  try {
    const { email, username, password } = req.body ?? {};
    const rawIdentifier = email || username;

    if (!isText(rawIdentifier) || !isText(password)) {
      return res.status(400).json({
        message: "All fields are required",
        success: false,
      });
    }

    // Emails and usernames are both stored in lowercase.
    const identifier = rawIdentifier.trim().toLowerCase();

    const user = await User.findOne({
      $or: [
        { email: identifier },
        { username: identifier },
      ],
    });

    if (!user) {
      return res.status(400).json({
        message: "Invalid email or password",
        success: false,
      });
    }

    const passwordMatches = await bcrypt.compare(password, user.password);

    if (!passwordMatches) {
      return res.status(400).json({
        message: "Invalid email or password",
        success: false,
      });
    }

    const token = jwt.sign({ userId: user._id }, process.env.JWT_SECRET, { expiresIn: "7d" });

    res.cookie("token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.status(200).json({
      message: "Login successfull",
      success: true,
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        name: user.name,
      }
    });

  } catch (error) {
    console.log(error.message);

    return res.status(500).json({
    success: false,
    message: "Internal server error",
  });
  }
}

export const logout = async (req, res) => {
  res.clearCookie("token", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
  });


  res.json({
    success: true,
    message: "Logged out successfully"
  })
}