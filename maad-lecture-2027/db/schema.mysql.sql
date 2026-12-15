-- ============================================================================
-- MAAD Lecture Series 2027 — "Under the Prostheses: Fixed and Removable"
-- Schema for MariaDB 10.5 / MySQL 8 (cPanel hosting, phpMyAdmin)
--
-- How to run: phpMyAdmin -> select the database -> SQL tab -> paste -> Go.
-- Tables are prefixed lec_ so they can sit beside the existing JSC table
-- `registrations` in `maadxmapevents` without touching it. To keep MAAD lecture
-- data fully separate, create an empty database in cPanel > MySQL Databases and
-- run this file there instead.
-- ============================================================================

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
SET time_zone = "+00:00";

-- ---------- Registrations (one row per booking) -----------------------------
CREATE TABLE IF NOT EXISTS `lec_registrations` (
  `id` varchar(20) NOT NULL,                              -- e.g. MAAD27-K3F9QZ
  `category` enum('UG_GAP','PG_GDP','MDSA') NOT NULL,
  `package_type` enum('LECTURE','LECTURE_WORKSHOP') NOT NULL,
  `membership` enum('MAAD_MEMBER','NON_MEMBER') NOT NULL,
  `category_label` varchar(100) NOT NULL,
  `pax_count` tinyint(4) NOT NULL DEFAULT 1,
  `total_amount` decimal(8,2) NOT NULL DEFAULT 0.00,
  `payment_method` enum('BILLPLZ','MANUAL_RECEIPT') NOT NULL,
  `paid` tinyint(1) NOT NULL DEFAULT 0,
  `paid_at` datetime DEFAULT NULL,
  `bill_id` varchar(100) DEFAULT NULL,
  `bill_url` varchar(500) DEFAULT NULL,
  `receipt_data` longtext DEFAULT NULL,                   -- base64 of uploaded slip (max 3MB file)
  `receipt_mime` varchar(60) DEFAULT NULL,
  `receipt_filename` varchar(150) DEFAULT NULL,
  `receipt_status` enum('PENDING','APPROVED','REJECTED') DEFAULT NULL,
  `consent_tnc` tinyint(1) NOT NULL DEFAULT 0,
  `consent_pdpa` tinyint(1) NOT NULL DEFAULT 0,
  `registered_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_lec_bill` (`bill_id`),
  KEY `idx_lec_status` (`paid`,`payment_method`,`receipt_status`),
  KEY `idx_lec_reg_date` (`registered_at`),
  CONSTRAINT `chk_lec_pax` CHECK (`pax_count` = 1),
  CONSTRAINT `chk_lec_mdsa_member` CHECK (`category` <> 'MDSA' OR `membership` = 'MAAD_MEMBER')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Attendees (delegates; one QR ticket each) ------------------------
CREATE TABLE IF NOT EXISTS `lec_attendees` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `registration_id` varchar(20) NOT NULL,
  `is_primary` tinyint(1) NOT NULL DEFAULT 1,
  `title` varchar(20) NOT NULL DEFAULT '',
  `full_name` varchar(255) NOT NULL,
  `email` varchar(255) NOT NULL,
  `phone_mobile` varchar(30) DEFAULT NULL,
  `phone_office` varchar(30) DEFAULT NULL,
  `institution` varchar(255) DEFAULT NULL,
  `address_practice` varchar(500) DEFAULT NULL,
  `mdc_no` varchar(40) DEFAULT NULL,
  `food_preference` enum('Non-vegetarian','Vegetarian') NOT NULL DEFAULT 'Non-vegetarian',
  `qr_hash` varchar(64) NOT NULL,                         -- encoded in the ticket QR
  `checked_in` tinyint(1) NOT NULL DEFAULT 0,
  `ci_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_lec_qr` (`qr_hash`),
  KEY `idx_lec_att_reg` (`registration_id`),
  KEY `idx_lec_att_email` (`email`),
  CONSTRAINT `fk_lec_att_reg` FOREIGN KEY (`registration_id`)
    REFERENCES `lec_registrations` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Workshop seats (cap 10) are counted and locked in the API (GET_LOCK), not here.
-- A seat is held by any non-rejected Lecture + Workshop registration that is paid,
-- a manual transfer awaiting review, or an unpaid online bill younger than 60 minutes.
