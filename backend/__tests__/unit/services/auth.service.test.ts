/**
 * Authentication Service Unit Tests
 * Test-Driven Development approach for authentication functionality
 * 
 * RED Phase: Write failing tests for all authentication scenarios
 * GREEN Phase: Implement minimal code to pass tests
 * REFACTOR Phase: Optimize and clean up implementation
 */

import { AuthService } from '../../../src/services/auth.service';
import { testUtils } from '../../setup';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

describe('AuthService', () => {
  let authService: AuthService;

  beforeEach(() => {
    authService = new AuthService();
  });

  describe('User Registration', () => {
    describe('RED Phase: Failing Tests First', () => {
      it('should register a new user with valid data', async () => {
        const userData = {
          email: testUtils.generateRandomEmail(),
          password: 'SecurePassword123!',
          firstName: 'John',
          lastName: 'Doe',
        };

        const result = await authService.register(userData);

        expect(result).toBeDefined();
        expect(result.user.email).toBe(userData.email);
        expect(result.user.profile?.firstName).toBe(userData.firstName);
        expect(result.user.profile?.lastName).toBe(userData.lastName);
        expect(result.user.isVerified).toBe(false);
        expect(result.user.password).not.toBe(userData.password); // Should be hashed
        expect(result.tokens).toBeDefined();
        expect(result.tokens.accessToken).toBeDefined();
        expect(result.tokens.refreshToken).toBeDefined();
      });

      it('should hash the password during registration', async () => {
        const userData = {
          email: testUtils.generateRandomEmail(),
          password: 'PlainPassword123',
          firstName: 'Jane',
          lastName: 'Smith',
        };

        const result = await authService.register(userData);
        
        // Verify password is hashed
        expect(result.user.password).not.toBe(userData.password);
        
        // Verify the hash is valid
        const isValidHash = await bcrypt.compare(userData.password, result.user.password);
        expect(isValidHash).toBe(true);
      });

      it('should reject registration with duplicate email', async () => {
        const userData = {
          email: 'duplicate@example.com',
          password: 'Password123!',
          firstName: 'User',
          lastName: 'One',
        };

        // First registration should succeed
        await authService.register(userData);

        // Second registration with same email should fail
        await expect(authService.register({
          ...userData,
          firstName: 'User',
          lastName: 'Two',
        })).rejects.toThrow('Email already exists');
      });

      it('should validate email format during registration', async () => {
        const invalidEmails = [
          'invalid-email',
          '@domain.com',
          'user@',
          'user@.com',
          '',
        ];

        for (const email of invalidEmails) {
          await expect(authService.register({
            email,
            password: 'ValidPassword123!',
            firstName: 'Test',
            lastName: 'User',
          })).rejects.toThrow('Invalid email format');
        }
      });

      it('should validate password strength during registration', async () => {
        const weakPasswords = [
          'weak',           // Too short
          '12345678',       // Only numbers
          'password',       // Only lowercase
          'PASSWORD',       // Only uppercase
          'Password',       // Missing numbers
          'Password123',    // Missing special characters
        ];

        for (const password of weakPasswords) {
          await expect(authService.register({
            email: testUtils.generateRandomEmail(),
            password,
            firstName: 'Test',
            lastName: 'User',
          })).rejects.toThrow('Password does not meet security requirements');
        }
      });

      it('should validate required fields during registration', async () => {
        const requiredFields = ['email', 'password', 'firstName', 'lastName'];
        
        for (const field of requiredFields) {
          const userData = {
            email: testUtils.generateRandomEmail(),
            password: 'ValidPassword123!',
            firstName: 'John',
            lastName: 'Doe',
          };
          
          delete (userData as any)[field];
          
          await expect(authService.register(userData as any))
            .rejects.toThrow(`${field} is required`);
        }
      });

      it('should create email verification token during registration', async () => {
        const userData = {
          email: testUtils.generateRandomEmail(),
          password: 'SecurePassword123!',
          firstName: 'John',
          lastName: 'Doe',
        };

        const result = await authService.register(userData);

        // Check if verification session was created
        const verificationSession = await testUtils.prisma.session.findFirst({
          where: {
            userId: result.user.id,
            type: 'EMAIL_VERIFICATION',
          },
        });

        expect(verificationSession).toBeDefined();
        expect(verificationSession?.expiresAt).toBeInstanceOf(Date);
        expect(verificationSession?.expiresAt.getTime()).toBeGreaterThan(Date.now());
      });
    });
  });

  describe('User Login', () => {
    describe('RED Phase: Failing Tests First', () => {
      it('should login user with valid credentials', async () => {
        // Setup: Create a verified user
        const userData = {
          email: testUtils.generateRandomEmail(),
          password: 'ValidPassword123!',
          firstName: 'John',
          lastName: 'Doe',
        };
        
        const registeredUser = await authService.register(userData);
        
        // Verify the user (simulate email verification)
        await authService.verifyEmail(registeredUser.user.id);

        // Test login
        const loginResult = await authService.login({
          email: userData.email,
          password: userData.password,
        });

        expect(loginResult).toBeDefined();
        expect(loginResult.user.email).toBe(userData.email);
        expect(loginResult.user.isVerified).toBe(true);
        expect(loginResult.tokens.accessToken).toBeDefined();
        expect(loginResult.tokens.refreshToken).toBeDefined();
      });

      it('should reject login with invalid email', async () => {
        await expect(authService.login({
          email: 'nonexistent@example.com',
          password: 'AnyPassword123!',
        })).rejects.toThrow('Invalid credentials');
      });

      it('should reject login with invalid password', async () => {
        // Setup: Create user
        const userData = {
          email: testUtils.generateRandomEmail(),
          password: 'CorrectPassword123!',
          firstName: 'John',
          lastName: 'Doe',
        };
        
        await authService.register(userData);

        // Test with wrong password
        await expect(authService.login({
          email: userData.email,
          password: 'WrongPassword123!',
        })).rejects.toThrow('Invalid credentials');
      });

      it('should reject login for unverified users', async () => {
        // Setup: Create unverified user
        const userData = {
          email: testUtils.generateRandomEmail(),
          password: 'ValidPassword123!',
          firstName: 'John',
          lastName: 'Doe',
        };
        
        await authService.register(userData);

        // Test login without verification
        await expect(authService.login({
          email: userData.email,
          password: userData.password,
        })).rejects.toThrow('Email not verified');
      });

      it('should reject login for inactive users', async () => {
        // Setup: Create and verify user
        const userData = {
          email: testUtils.generateRandomEmail(),
          password: 'ValidPassword123!',
          firstName: 'John',
          lastName: 'Doe',
        };
        
        const registeredUser = await authService.register(userData);
        await authService.verifyEmail(registeredUser.user.id);

        // Deactivate user
        await testUtils.prisma.user.update({
          where: { id: registeredUser.user.id },
          data: { isActive: false },
        });

        // Test login
        await expect(authService.login({
          email: userData.email,
          password: userData.password,
        })).rejects.toThrow('Account is inactive');
      });

      it('should update lastLoginAt on successful login', async () => {
        // Setup: Create and verify user
        const userData = {
          email: testUtils.generateRandomEmail(),
          password: 'ValidPassword123!',
          firstName: 'John',
          lastName: 'Doe',
        };
        
        const registeredUser = await authService.register(userData);
        await authService.verifyEmail(registeredUser.user.id);

        const beforeLogin = new Date();
        await testUtils.waitFor(10); // Small delay to ensure timestamp difference

        await authService.login({
          email: userData.email,
          password: userData.password,
        });

        const updatedUser = await testUtils.prisma.user.findUnique({
          where: { id: registeredUser.user.id },
        });

        expect(updatedUser?.lastLoginAt).toBeInstanceOf(Date);
        expect(updatedUser?.lastLoginAt?.getTime()).toBeGreaterThan(beforeLogin.getTime());
      });
    });
  });

  describe('Token Management', () => {
    describe('RED Phase: Failing Tests First', () => {
      it('should generate valid JWT tokens', async () => {
        const userId = testUtils.generateRandomString(36); // UUID-like string
        
        const tokens = await authService.generateTokens(userId);

        expect(tokens.accessToken).toBeDefined();
        expect(tokens.refreshToken).toBeDefined();

        // Verify access token
        const accessPayload = jwt.verify(tokens.accessToken, process.env.JWT_SECRET || 'test-secret') as any;
        expect(accessPayload.userId).toBe(userId);
        expect(accessPayload.type).toBe('access');

        // Verify refresh token
        const refreshPayload = jwt.verify(tokens.refreshToken, process.env.JWT_SECRET || 'test-secret') as any;
        expect(refreshPayload.userId).toBe(userId);
        expect(refreshPayload.type).toBe('refresh');
      });

      it('should store refresh token in database', async () => {
        const testUser = await testUtils.createTestUser({
          email: testUtils.generateRandomEmail(),
          password: 'TestPassword123!',
        });

        const tokens = await authService.generateTokens(testUser.id);

        // Check if refresh session was created
        const refreshSession = await testUtils.prisma.session.findFirst({
          where: {
            userId: testUser.id,
            type: 'REFRESH',
            token: tokens.refreshToken,
          },
        });

        expect(refreshSession).toBeDefined();
        expect(refreshSession?.expiresAt).toBeInstanceOf(Date);
        expect(refreshSession?.expiresAt.getTime()).toBeGreaterThan(Date.now());
      });

      it('should refresh access token with valid refresh token', async () => {
        const testUser = await testUtils.createTestUser({
          email: testUtils.generateRandomEmail(),
          password: 'TestPassword123!',
        });

        const initialTokens = await authService.generateTokens(testUser.id);
        
        // Wait a bit to ensure new token is different
        await testUtils.waitFor(100);
        
        const refreshResult = await authService.refreshToken(initialTokens.refreshToken);

        expect(refreshResult.accessToken).toBeDefined();
        expect(refreshResult.accessToken).not.toBe(initialTokens.accessToken);
        
        // Verify new access token
        const payload = jwt.verify(refreshResult.accessToken, process.env.JWT_SECRET || 'test-secret') as any;
        expect(payload.userId).toBe(testUser.id);
      });

      it('should reject expired refresh token', async () => {
        const testUser = await testUtils.createTestUser({
          email: testUtils.generateRandomEmail(),
          password: 'TestPassword123!',
        });

        // Create expired refresh token
        const expiredToken = jwt.sign(
          { userId: testUser.id, type: 'refresh' },
          process.env.JWT_SECRET || 'test-secret',
          { expiresIn: '1ms' }
        );

        // Wait to ensure token is expired
        await testUtils.waitFor(10);

        await expect(authService.refreshToken(expiredToken))
          .rejects.toThrow('Invalid or expired refresh token');
      });

      it('should reject invalid refresh token', async () => {
        const invalidToken = 'invalid.token.here';

        await expect(authService.refreshToken(invalidToken))
          .rejects.toThrow('Invalid or expired refresh token');
      });
    });
  });

  describe('Email Verification', () => {
    describe('RED Phase: Failing Tests First', () => {
      it('should verify user email with valid token', async () => {
        const userData = {
          email: testUtils.generateRandomEmail(),
          password: 'ValidPassword123!',
          firstName: 'John',
          lastName: 'Doe',
        };
        
        const registeredUser = await authService.register(userData);

        // User should not be verified initially
        expect(registeredUser.user.isVerified).toBe(false);

        // Verify email
        const result = await authService.verifyEmail(registeredUser.user.id);

        expect(result.success).toBe(true);

        // Check if user is now verified
        const updatedUser = await testUtils.prisma.user.findUnique({
          where: { id: registeredUser.user.id },
        });

        expect(updatedUser?.isVerified).toBe(true);
      });

      it('should handle verification of already verified user', async () => {
        const testUser = await testUtils.createTestUser({
          email: testUtils.generateRandomEmail(),
          password: 'TestPassword123!',
          isVerified: true,
        });

        const result = await authService.verifyEmail(testUser.id);

        expect(result.success).toBe(true);
        expect(result.message).toContain('already verified');
      });

      it('should reject verification with invalid user ID', async () => {
        const invalidUserId = testUtils.generateRandomString(36);

        await expect(authService.verifyEmail(invalidUserId))
          .rejects.toThrow('User not found');
      });
    });
  });

  describe('Password Reset', () => {
    describe('RED Phase: Failing Tests First', () => {
      it('should initiate password reset for existing user', async () => {
        const testUser = await testUtils.createTestUser({
          email: testUtils.generateRandomEmail(),
          password: 'OldPassword123!',
          isVerified: true,
        });

        const result = await authService.initiatePasswordReset(testUser.email);

        expect(result.success).toBe(true);

        // Check if reset session was created
        const resetSession = await testUtils.prisma.session.findFirst({
          where: {
            userId: testUser.id,
            type: 'RESET_PASSWORD',
          },
        });

        expect(resetSession).toBeDefined();
        expect(resetSession?.expiresAt).toBeInstanceOf(Date);
        expect(resetSession?.expiresAt.getTime()).toBeGreaterThan(Date.now());
      });

      it('should handle password reset for non-existent email gracefully', async () => {
        const result = await authService.initiatePasswordReset('nonexistent@example.com');

        // Should not reveal that email doesn't exist (security best practice)
        expect(result.success).toBe(true);
        expect(result.message).toContain('If the email exists');
      });

      it('should reset password with valid reset token', async () => {
        const testUser = await testUtils.createTestUser({
          email: testUtils.generateRandomEmail(),
          password: 'OldPassword123!',
          isVerified: true,
        });

        // Initiate password reset
        await authService.initiatePasswordReset(testUser.email);

        // Get reset token
        const resetSession = await testUtils.prisma.session.findFirst({
          where: {
            userId: testUser.id,
            type: 'RESET_PASSWORD',
          },
        });

        const newPassword = 'NewPassword123!';
        const result = await authService.resetPassword(resetSession!.token, newPassword);

        expect(result.success).toBe(true);

        // Verify password was changed
        const updatedUser = await testUtils.prisma.user.findUnique({
          where: { id: testUser.id },
        });

        const isNewPasswordValid = await bcrypt.compare(newPassword, updatedUser!.password);
        expect(isNewPasswordValid).toBe(true);

        // Reset session should be deleted
        const deletedSession = await testUtils.prisma.session.findUnique({
          where: { id: resetSession!.id },
        });
        expect(deletedSession).toBeNull();
      });

      it('should reject password reset with expired token', async () => {
        const testUser = await testUtils.createTestUser({
          email: testUtils.generateRandomEmail(),
          password: 'OldPassword123!',
          isVerified: true,
        });

        // Create expired reset session
        const expiredSession = await testUtils.prisma.session.create({
          data: {
            userId: testUser.id,
            token: testUtils.generateRandomString(),
            type: 'RESET_PASSWORD',
            expiresAt: new Date(Date.now() - 1000), // Expired 1 second ago
          },
        });

        await expect(authService.resetPassword(expiredSession.token, 'NewPassword123!'))
          .rejects.toThrow('Invalid or expired reset token');
      });

      it('should reject password reset with invalid token', async () => {
        const invalidToken = 'invalid-token';

        await expect(authService.resetPassword(invalidToken, 'NewPassword123!'))
          .rejects.toThrow('Invalid or expired reset token');
      });
    });
  });

  describe('Security Features', () => {
    describe('Rate Limiting Protection', () => {
      it('should implement rate limiting for login attempts', async () => {
        const userData = {
          email: testUtils.generateRandomEmail(),
          password: 'ValidPassword123!',
          firstName: 'John',
          lastName: 'Doe',
        };
        
        await authService.register(userData);

        // Simulate multiple failed login attempts
        const maxAttempts = 5;
        for (let i = 0; i < maxAttempts; i++) {
          try {
            await authService.login({
              email: userData.email,
              password: 'WrongPassword123!',
            });
          } catch (error) {
            // Expected to fail
          }
        }

        // Next attempt should be rate limited
        await expect(authService.login({
          email: userData.email,
          password: 'WrongPassword123!',
        })).rejects.toThrow('Too many login attempts');
      });

      it('should implement rate limiting for password reset attempts', async () => {
        const email = testUtils.generateRandomEmail();

        // Simulate multiple reset attempts
        const maxAttempts = 3;
        for (let i = 0; i < maxAttempts; i++) {
          await authService.initiatePasswordReset(email);
        }

        // Next attempt should be rate limited
        await expect(authService.initiatePasswordReset(email))
          .rejects.toThrow('Too many password reset attempts');
      });
    });

    describe('Session Management', () => {
      it('should revoke all user sessions on password change', async () => {
        const testUser = await testUtils.createTestUser({
          email: testUtils.generateRandomEmail(),
          password: 'OldPassword123!',
          isVerified: true,
        });

        // Create multiple sessions
        const tokens1 = await authService.generateTokens(testUser.id);
        const tokens2 = await authService.generateTokens(testUser.id);

        // Verify sessions exist
        const sessionsBefore = await testUtils.prisma.session.findMany({
          where: { userId: testUser.id },
        });
        expect(sessionsBefore.length).toBeGreaterThanOrEqual(2);

        // Change password
        const resetResult = await authService.initiatePasswordReset(testUser.email);
        const resetSession = await testUtils.prisma.session.findFirst({
          where: {
            userId: testUser.id,
            type: 'RESET_PASSWORD',
          },
        });

        await authService.resetPassword(resetSession!.token, 'NewPassword123!');

        // All sessions should be revoked except the new ones
        const sessionsAfter = await testUtils.prisma.session.findMany({
          where: { userId: testUser.id },
        });
        
        // Old refresh tokens should be invalid
        await expect(authService.refreshToken(tokens1.refreshToken))
          .rejects.toThrow('Invalid or expired refresh token');
        await expect(authService.refreshToken(tokens2.refreshToken))
          .rejects.toThrow('Invalid or expired refresh token');
      });

      it('should logout and revoke specific session', async () => {
        const testUser = await testUtils.createTestUser({
          email: testUtils.generateRandomEmail(),
          password: 'TestPassword123!',
          isVerified: true,
        });

        const tokens = await authService.generateTokens(testUser.id);

        // Logout should revoke the refresh token
        const result = await authService.logout(tokens.refreshToken);
        expect(result.success).toBe(true);

        // Refresh token should no longer work
        await expect(authService.refreshToken(tokens.refreshToken))
          .rejects.toThrow('Invalid or expired refresh token');
      });
    });
  });
});