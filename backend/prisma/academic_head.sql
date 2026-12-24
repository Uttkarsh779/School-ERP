-- Additive only, safe to run more than once: the "Academic Head" designation.
ALTER TYPE "StaffCategory" ADD VALUE IF NOT EXISTS 'ACADEMIC_HEAD' AFTER 'COORDINATOR';
