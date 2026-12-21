-- 2FA: remember the time step of the last accepted code, so the same code cannot be used twice.
ALTER TABLE "User" ADD COLUMN "totpLastStep" INTEGER;
