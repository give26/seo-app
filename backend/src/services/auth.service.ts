/**
 * Authentication Service
 * GREEN Phase: Minimal implementation to pass all tests
 * 
 * Implements comprehensive authentication functionality including:
 * - User registration with validation
 * - Secure login with multiple checks
 * - JWT token management
 * - Email verification
 * - Password reset
 * - Rate limiting and security features
 * - Session management
 */

import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Redis } from 'ioredis';
import crypto from 'crypto';

// Types and interfaces
interface RegisterData {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
}

interface LoginData {
  email: string;
  password: string;
}

interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

interface AuthResult {
  user: any;
  tokens: AuthTokens;
}

interface ServiceResult {
  success: boolean;
  message?: string;
}

export class AuthService {
  private prisma: PrismaClient;
  private redis: Redis;
  
  // Security constants
  private readonly PASSWORD_SALT_ROUNDS = 12;
  private readonly ACCESS_TOKEN_EXPIRES = '15m';
  private readonly REFRESH_TOKEN_EXPIRES = '7d';
  private readonly VERIFICATION_TOKEN_EXPIRES = '24h';
  private readonly RESET_TOKEN_EXPIRES = '1h';
  
  // Rate limiting constants
  private readonly MAX_LOGIN_ATTEMPTS = 5;
  private readonly LOGIN_ATTEMPT_WINDOW = 15 * 60; // 15 minutes
  private readonly MAX_RESET_ATTEMPTS = 3;
  private readonly RESET_ATTEMPT_WINDOW = 60 * 60; // 1 hour
  
  constructor() {
    this.prisma = new PrismaClient();
    this.redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');
  }

  /**
   * Register a new user
   */
  async register(userData: RegisterData): Promise<AuthResult> {
    // Validation
    await this.validateRegistrationData(userData);
    
    // Check if user already exists
    const existingUser = await this.prisma.user.findUnique({
      where: { email: userData.email },
    });
    
    if (existingUser) {
      throw new Error('Email already exists');
    }
    
    // Hash password
    const hashedPassword = await bcrypt.hash(userData.password, this.PASSWORD_SALT_ROUNDS);
    
    // Create user with profile
    const user = await this.prisma.user.create({
      data: {
        email: userData.email,
        password: hashedPassword,
        isVerified: false,
        profile: {
          create: {
            firstName: userData.firstName,
            lastName: userData.lastName,
          },
        },
      },
      include: {
        profile: true,
      },
    });
    
    // Generate tokens
    const tokens = await this.generateTokens(user.id);
    
    // Create email verification token
    await this.createVerificationToken(user.id);
    
    return { user, tokens };
  }

  /**
   * Login user
   */
  async login(loginData: LoginData): Promise<AuthResult> {
    // Check rate limiting
    await this.checkLoginRateLimit(loginData.email);
    
    // Find user
    const user = await this.prisma.user.findUnique({
      where: { email: loginData.email },
      include: { profile: true },
    });
    
    if (!user) {
      await this.recordLoginAttempt(loginData.email);
      throw new Error('Invalid credentials');
    }
    
    // Verify password
    const isValidPassword = await bcrypt.compare(loginData.password, user.password);
    if (!isValidPassword) {
      await this.recordLoginAttempt(loginData.email);
      throw new Error('Invalid credentials');
    }
    
    // Check if user is verified
    if (!user.isVerified) {
      throw new Error('Email not verified');
    }
    
    // Check if user is active
    if (!user.isActive) {
      throw new Error('Account is inactive');
    }
    
    // Clear login attempts on successful login
    await this.clearLoginAttempts(loginData.email);
    
    // Update last login time
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    
    // Generate tokens
    const tokens = await this.generateTokens(user.id);
    
    return { user, tokens };
  }

  /**
   * Generate JWT tokens
   */
  async generateTokens(userId: string): Promise<AuthTokens> {
    const jwtSecret = process.env.JWT_SECRET || 'test-secret';
    
    // Generate access token
    const accessToken = jwt.sign(
      { userId, type: 'access' },
      jwtSecret,
      { expiresIn: this.ACCESS_TOKEN_EXPIRES }
    );
    
    // Generate refresh token
    const refreshToken = jwt.sign(
      { userId, type: 'refresh' },
      jwtSecret,
      { expiresIn: this.REFRESH_TOKEN_EXPIRES }
    );
    
    // Store refresh token in database
    await this.prisma.session.create({
      data: {
        userId,
        token: refreshToken,
        type: 'REFRESH',
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
      },
    });
    
    return { accessToken, refreshToken };
  }

  /**
   * Refresh access token
   */
  async refreshToken(refreshToken: string): Promise<{ accessToken: string }> {
    try {
      // Verify refresh token
      const payload = jwt.verify(refreshToken, process.env.JWT_SECRET || 'test-secret') as any;
      
      if (payload.type !== 'refresh') {
        throw new Error('Invalid token type');
      }
      
      // Check if session exists in database
      const session = await this.prisma.session.findFirst({
        where: {
          userId: payload.userId,
          token: refreshToken,
          type: 'REFRESH',
          expiresAt: {
            gt: new Date(),
          },
        },
      });
      
      if (!session) {
        throw new Error('Session not found or expired');
      }
      
      // Generate new access token
      const accessToken = jwt.sign(
        { userId: payload.userId, type: 'access' },
        process.env.JWT_SECRET || 'test-secret',
        { expiresIn: this.ACCESS_TOKEN_EXPIRES }
      );
      
      return { accessToken };
    } catch (error) {
      throw new Error('Invalid or expired refresh token');
    }
  }

  /**
   * Verify user email
   */
  async verifyEmail(userId: string): Promise<ServiceResult> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    
    if (!user) {
      throw new Error('User not found');
    }
    
    if (user.isVerified) {
      return {
        success: true,
        message: 'User is already verified',
      };
    }
    
    // Update user verification status
    await this.prisma.user.update({
      where: { id: userId },
      data: { isVerified: true },
    });
    
    // Delete verification sessions
    await this.prisma.session.deleteMany({
      where: {
        userId,
        type: 'EMAIL_VERIFICATION',
      },
    });
    
    return { success: true };
  }

  /**
   * Initiate password reset
   */
  async initiatePasswordReset(email: string): Promise<ServiceResult> {
    // Check rate limiting
    await this.checkResetRateLimit(email);
    
    const user = await this.prisma.user.findUnique({
      where: { email },
    });
    
    // Don't reveal if user exists (security best practice)
    if (!user) {
      return {
        success: true,
        message: 'If the email exists, a reset link has been sent',
      };
    }
    
    // Record reset attempt
    await this.recordResetAttempt(email);
    
    // Generate reset token
    const resetToken = crypto.randomBytes(32).toString('hex');
    
    // Store reset token
    await this.prisma.session.create({
      data: {
        userId: user.id,
        token: resetToken,
        type: 'RESET_PASSWORD',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000), // 1 hour
      },
    });
    
    // In a real application, send email here
    // await this.emailService.sendPasswordReset(email, resetToken);
    
    return {
      success: true,
      message: 'If the email exists, a reset link has been sent',
    };
  }

  /**
   * Reset password with token
   */
  async resetPassword(token: string, newPassword: string): Promise<ServiceResult> {
    // Validate password
    this.validatePassword(newPassword);
    
    // Find reset session
    const resetSession = await this.prisma.session.findFirst({
      where: {
        token,
        type: 'RESET_PASSWORD',
        expiresAt: {
          gt: new Date(),
        },
      },
    });
    
    if (!resetSession) {
      throw new Error('Invalid or expired reset token');
    }
    
    // Hash new password
    const hashedPassword = await bcrypt.hash(newPassword, this.PASSWORD_SALT_ROUNDS);
    
    // Update user password
    await this.prisma.user.update({
      where: { id: resetSession.userId },
      data: { password: hashedPassword },
    });
    
    // Delete reset session
    await this.prisma.session.delete({
      where: { id: resetSession.id },
    });
    
    // Revoke all user sessions (security measure)
    await this.revokeAllUserSessions(resetSession.userId);
    
    return { success: true };
  }

  /**
   * Logout user
   */
  async logout(refreshToken: string): Promise<ServiceResult> {
    // Delete the specific refresh token session
    await this.prisma.session.deleteMany({
      where: {
        token: refreshToken,
        type: 'REFRESH',
      },
    });
    
    return { success: true };
  }

  // Private helper methods

  /**
   * Validate registration data
   */
  private async validateRegistrationData(userData: RegisterData): Promise<void> {
    // Check required fields
    const requiredFields = ['email', 'password', 'firstName', 'lastName'];
    for (const field of requiredFields) {
      if (!userData[field as keyof RegisterData]) {
        throw new Error(`${field} is required`);
      }
    }
    
    // Validate email format
    if (!this.isValidEmail(userData.email)) {
      throw new Error('Invalid email format');
    }
    
    // Validate password strength
    this.validatePassword(userData.password);
  }

  /**
   * Validate email format
   */
  private isValidEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }

  /**
   * Validate password strength
   */
  private validatePassword(password: string): void {
    if (password.length < 8) {
      throw new Error('Password does not meet security requirements');
    }
    
    const hasLowercase = /[a-z]/.test(password);
    const hasUppercase = /[A-Z]/.test(password);
    const hasNumbers = /\d/.test(password);
    const hasSpecialChar = /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password);
    
    if (!hasLowercase || !hasUppercase || !hasNumbers || !hasSpecialChar) {
      throw new Error('Password does not meet security requirements');
    }
  }

  /**
   * Create email verification token
   */
  private async createVerificationToken(userId: string): Promise<void> {
    const verificationToken = crypto.randomBytes(32).toString('hex');
    
    await this.prisma.session.create({
      data: {
        userId,
        token: verificationToken,
        type: 'EMAIL_VERIFICATION',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
      },
    });
  }

  /**
   * Check login rate limiting
   */
  private async checkLoginRateLimit(email: string): Promise<void> {
    const key = `login_attempts:${email}`;
    const attempts = await this.redis.get(key);
    
    if (attempts && parseInt(attempts) >= this.MAX_LOGIN_ATTEMPTS) {
      throw new Error('Too many login attempts');
    }
  }

  /**
   * Record login attempt
   */
  private async recordLoginAttempt(email: string): Promise<void> {
    const key = `login_attempts:${email}`;
    await this.redis.incr(key);
    await this.redis.expire(key, this.LOGIN_ATTEMPT_WINDOW);
  }

  /**
   * Clear login attempts
   */
  private async clearLoginAttempts(email: string): Promise<void> {
    const key = `login_attempts:${email}`;
    await this.redis.del(key);
  }

  /**
   * Check password reset rate limiting
   */
  private async checkResetRateLimit(email: string): Promise<void> {
    const key = `reset_attempts:${email}`;
    const attempts = await this.redis.get(key);
    
    if (attempts && parseInt(attempts) >= this.MAX_RESET_ATTEMPTS) {
      throw new Error('Too many password reset attempts');
    }
  }

  /**
   * Record password reset attempt
   */
  private async recordResetAttempt(email: string): Promise<void> {
    const key = `reset_attempts:${email}`;
    await this.redis.incr(key);
    await this.redis.expire(key, this.RESET_ATTEMPT_WINDOW);
  }

  /**
   * Revoke all user sessions
   */
  private async revokeAllUserSessions(userId: string): Promise<void> {
    await this.prisma.session.deleteMany({
      where: {
        userId,
        type: 'REFRESH',
      },
    });
  }
}