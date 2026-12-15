-- ============================================================================
-- Append MAAD events to the EXISTING `registrations` table (no rename, no drop).
-- Database: maadxmapevents.   phpMyAdmin -> SQL tab -> paste -> Go.
--
-- What it does:
--   * adds the columns the app needs (only the ones that are missing);
--   * adds `event_code`; every row already in the table is tagged 'JSC2026';
--   * relaxes the old NOT NULL columns (name, email, phone, cat) so new rows
--     that keep the person's details in `attendees` can be inserted;
--   * makes the email unique per event instead of unique across all events;
--   * creates `attendees` if it does not exist.
-- Old rows are not changed or deleted. Safe to run more than once.
-- Needs MariaDB 10.5+ (ADD COLUMN IF NOT EXISTS).
-- ============================================================================

-- 1. Same charset/collation as `attendees` so the two tables join cleanly.
ALTER TABLE `registrations` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 2. Legacy columns that new rows do not fill.
ALTER TABLE `registrations`
  MODIFY COLUMN IF EXISTS `id`    varchar(20)  NOT NULL,
  MODIFY COLUMN IF EXISTS `name`  varchar(255) NULL,
  MODIFY COLUMN IF EXISTS `email` varchar(255) NULL,
  MODIFY COLUMN IF EXISTS `phone` varchar(30)  NULL,
  MODIFY COLUMN IF EXISTS `cat`   varchar(40)  NULL;

-- 3. New columns.
ALTER TABLE `registrations`
  ADD COLUMN IF NOT EXISTS `event_code`       varchar(30)  NOT NULL DEFAULT 'JSC2026' AFTER `id`,
  ADD COLUMN IF NOT EXISTS `category`         varchar(40)  NULL,
  ADD COLUMN IF NOT EXISTS `package_type`     varchar(40)  NULL,
  ADD COLUMN IF NOT EXISTS `membership`       varchar(30)  NULL,
  ADD COLUMN IF NOT EXISTS `category_label`   varchar(120) NULL,
  ADD COLUMN IF NOT EXISTS `pax_count`        tinyint(4)   NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS `total_amount`     decimal(8,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS `payment_method`   varchar(30)  NULL,
  ADD COLUMN IF NOT EXISTS `paid`             tinyint(1)   NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `paid_at`          datetime     NULL,
  ADD COLUMN IF NOT EXISTS `bill_id`          varchar(100) NULL,
  ADD COLUMN IF NOT EXISTS `bill_url`         varchar(500) NULL,
  ADD COLUMN IF NOT EXISTS `receipt_data`     longtext     NULL,
  ADD COLUMN IF NOT EXISTS `receipt_mime`     varchar(60)  NULL,
  ADD COLUMN IF NOT EXISTS `receipt_filename` varchar(250) NULL,
  ADD COLUMN IF NOT EXISTS `receipt_status`   varchar(20)  NULL,
  ADD COLUMN IF NOT EXISTS `consent_tnc`      tinyint(1)   NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `consent_pdpa`     tinyint(1)   NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `registered_at`    datetime     NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `updated_at`       datetime     NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp();

-- 4. Indexes. Email is unique per event (NULL emails, used by new rows, never clash).
ALTER TABLE `registrations`
  DROP INDEX IF EXISTS `uq_email`,
  ADD UNIQUE INDEX IF NOT EXISTS `uq_reg_event_email` (`event_code`, `email`),
  ADD INDEX IF NOT EXISTS `idx_reg_event`  (`event_code`),
  ADD INDEX IF NOT EXISTS `idx_reg_bill`   (`bill_id`);

-- 5. Delegates (one row per person, one QR hash each).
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

-- Next event: no SQL needed. Set EVENT_SLUG and ID_PREFIX on the host (e.g. MAAD2028 / MAAD28).
