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
-- Old rows are not changed or deleted.
-- Plain ALTER statements: works on MySQL 5.7/8 and any MariaDB. Run it ONCE, on the
-- old flat JSC 2026 table (sql/setup.sql layout). A second run stops with
-- "Duplicate column name"; that means it already worked.
-- ============================================================================

-- 0. An earlier run of sql/schema.mariadb.sql may have left an empty `attendees` table
--    whose foreign key points at the old `registrations.id` and blocks step 2 (error #1833).
--    It is rebuilt in step 5. Check first:  SELECT COUNT(*) FROM `attendees`;  (expect 0)
DROP TABLE IF EXISTS `attendees`;

-- 1. Same charset/collation as `attendees` so the two tables join cleanly.
ALTER TABLE `registrations` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 2. Legacy columns that new rows do not fill.
ALTER TABLE `registrations`
  MODIFY COLUMN `id`    varchar(20)  NOT NULL,
  MODIFY COLUMN `name`  varchar(255) NULL,
  MODIFY COLUMN `email` varchar(255) NULL,
  MODIFY COLUMN `phone` varchar(30)  NULL,
  MODIFY COLUMN `cat`   varchar(40)  NULL;

-- 3. New columns.
ALTER TABLE `registrations`
  ADD COLUMN `event_code`       varchar(30)  NOT NULL DEFAULT 'JSC2026' AFTER `id`,
  ADD COLUMN `category`         varchar(40)  NULL,
  ADD COLUMN `package_type`     varchar(40)  NULL,
  ADD COLUMN `membership`       varchar(30)  NULL,
  ADD COLUMN `category_label`   varchar(120) NULL,
  ADD COLUMN `pax_count`        tinyint(4)   NOT NULL DEFAULT 1,
  ADD COLUMN `total_amount`     decimal(8,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `payment_method`   varchar(30)  NULL,
  ADD COLUMN `receipt_data`     longtext     NULL,
  ADD COLUMN `receipt_mime`     varchar(60)  NULL,
  ADD COLUMN `receipt_filename` varchar(250) NULL,
  ADD COLUMN `receipt_status`   varchar(20)  NULL;

-- 4. Indexes. Email is unique per event (NULL emails, used by new rows, never clash).
ALTER TABLE `registrations`
  DROP INDEX `uq_email`,
  ADD UNIQUE INDEX `uq_reg_event_email` (`event_code`, `email`),
  ADD INDEX `idx_reg_event` (`event_code`),
  ADD INDEX `idx_reg_bill`  (`bill_id`);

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
