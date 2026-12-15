-- ============================================================================
-- MAAD events — MariaDB 10.5+ / MySQL 8 schema for the root app
-- Database: maadxmapevents    Tables: registrations (booking) + attendees (delegates)
--
-- phpMyAdmin -> select the database -> SQL tab -> paste -> Go.
-- Safe to re-run (CREATE TABLE IF NOT EXISTS). It never drops anything.
--
-- WARNING: if `registrations` already exists with the old flat JSC 2026 layout
-- (sql/setup.sql: columns name, cat, fee, ic ...), this file will NOT change it
-- and the app will refuse to start (the startup check lists the missing columns).
-- In that case set REG_TABLE / ATT_TABLE in .env to other names, or back the old
-- table up and rename it first.
-- ============================================================================

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";

CREATE TABLE IF NOT EXISTS `registrations` (
  `id`               varchar(20)  NOT NULL,                         -- MAAD27-1001
  `category`         enum('UG_GAP','PG_GDP','MDSA') NOT NULL,
  `package_type`     enum('LECTURE','LECTURE_WORKSHOP') NOT NULL,
  `membership`       enum('MAAD_MEMBER','NON_MEMBER') NOT NULL,
  `category_label`   varchar(120) NOT NULL,
  `pax_count`        tinyint(4)   NOT NULL DEFAULT 1,                -- always 1 (no group rate)
  `total_amount`     decimal(8,2) NOT NULL DEFAULT 0.00,
  `payment_method`   enum('BILLPLZ','MANUAL_RECEIPT') NOT NULL,
  `paid`             tinyint(1)   NOT NULL DEFAULT 0,
  `paid_at`          datetime     DEFAULT NULL,
  `bill_id`          varchar(100) DEFAULT NULL,
  `bill_url`         varchar(500) DEFAULT NULL,
  `receipt_data`     longtext     DEFAULT NULL,                     -- base64 of the uploaded slip (max 5 MB file)
  `receipt_mime`     varchar(60)  DEFAULT NULL,
  `receipt_filename` varchar(250) DEFAULT NULL,
  `receipt_status`   enum('PENDING','APPROVED','REJECTED') DEFAULT NULL,
  `consent_tnc`      tinyint(1)   NOT NULL DEFAULT 0,
  `consent_pdpa`     tinyint(1)   NOT NULL DEFAULT 0,
  `registered_at`    datetime     NOT NULL DEFAULT current_timestamp(),
  `updated_at`       datetime     NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  CONSTRAINT `chk_reg_pax` CHECK (`pax_count` = 1),
  CONSTRAINT `chk_reg_mdsa_member` CHECK (`category` <> 'MDSA' OR `membership` = 'MAAD_MEMBER'),
  KEY `idx_reg_bill`   (`bill_id`),
  KEY `idx_reg_status` (`paid`,`receipt_status`),
  KEY `idx_reg_pkg`    (`package_type`),
  KEY `idx_reg_date`   (`registered_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `attendees` (
  `id`               bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `registration_id`  varchar(20)  NOT NULL,
  `is_primary`       tinyint(1)   NOT NULL DEFAULT 0,
  `title`            varchar(30)  NOT NULL DEFAULT '',
  `full_name`        varchar(255) NOT NULL,
  `nric_passport`    varchar(30)  DEFAULT NULL,
  `email`            varchar(255) NOT NULL,
  `phone_mobile`     varchar(30)  DEFAULT NULL,
  `phone_office`     varchar(30)  DEFAULT NULL,
  `institution`      varchar(255) DEFAULT NULL,
  `address_practice` text         DEFAULT NULL,
  `mdc_no`           varchar(40)  DEFAULT NULL,
  `food_preference`  enum('Non-vegetarian','Vegetarian') NOT NULL DEFAULT 'Non-vegetarian',
  `qr_hash`          varchar(64)  NOT NULL,
  `checked_in`       tinyint(1)   NOT NULL DEFAULT 0,
  `ci_mode`          varchar(50)  DEFAULT NULL,
  `ci_at`            datetime     DEFAULT NULL,
  `created_at`       datetime     NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_att_qr` (`qr_hash`),
  KEY `idx_att_reg`   (`registration_id`),
  KEY `idx_att_email` (`email`),
  KEY `idx_att_ci`    (`checked_in`),
  CONSTRAINT `fk_att_reg` FOREIGN KEY (`registration_id`)
    REFERENCES `registrations` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
