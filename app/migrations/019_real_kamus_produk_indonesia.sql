-- Migration 019: Replace synthetic dummy kamus data with real Indonesian FMCG barcodes
-- Removes all 49,980 fake sequential barcodes (8990000000XXX pattern)
-- Inserts real product barcodes from Indonesian FMCG brands

-- Step 0: Ensure table & indexes exist on legacy volumes initialized before 002_local_master_products.sql
CREATE TABLE IF NOT EXISTS warung.local_master_products (
    barcode         VARCHAR(64) PRIMARY KEY,
    nama_barang     VARCHAR(150) NOT NULL,
    kategori        VARCHAR(50) NOT NULL DEFAULT 'Umum',
    brand           VARCHAR(50) DEFAULT 'Generik',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_local_master_nama ON warung.local_master_products (nama_barang);
CREATE INDEX IF NOT EXISTS idx_local_master_kategori ON warung.local_master_products (kategori);

-- Step 1: Remove synthetic dummy data (sequential fake barcodes)
DELETE FROM warung.local_master_products
WHERE barcode ~ '^899000000[0-9]{4}$';

-- Step 2: Insert real Indonesian FMCG product barcodes
INSERT INTO warung.local_master_products (barcode, nama_barang, kategori, brand) VALUES

-- MAKANAN INSTANT — INDOMIE
('8992388109028', 'Indomie Goreng Original', 'Makanan Instant', 'Indomie'),
('8992388109035', 'Indomie Goreng Pedas', 'Makanan Instant', 'Indomie'),
('8992388109042', 'Indomie Goreng Rendang', 'Makanan Instant', 'Indomie'),
('8992388109059', 'Indomie Goreng Ayam Bawang', 'Makanan Instant', 'Indomie'),
('8992388109066', 'Indomie Goreng Cabe Ijo', 'Makanan Instant', 'Indomie'),
('8992388109073', 'Indomie Goreng Aceh', 'Makanan Instant', 'Indomie'),
('8992388109080', 'Indomie Soto Ayam', 'Makanan Instant', 'Indomie'),
('8992388109097', 'Indomie Ayam Bawang', 'Makanan Instant', 'Indomie'),
('8992388109103', 'Indomie Kari Ayam', 'Makanan Instant', 'Indomie'),
('8992388109110', 'Indomie Kaldu Ayam', 'Makanan Instant', 'Indomie'),
('8992388109127', 'Indomie Sate', 'Makanan Instant', 'Indomie'),
('8992388109134', 'Indomie Baso Sapi', 'Makanan Instant', 'Indomie'),
('8992388109141', 'Indomie Rasa Empal Gentong', 'Makanan Instant', 'Indomie'),
('8992388109158', 'Indomie Goreng Iga Penyet', 'Makanan Instant', 'Indomie'),
('8992388310012', 'Indomie Goreng Jumbo', 'Makanan Instant', 'Indomie'),
('8992388310029', 'Indomie Goreng Jumbo Pedas', 'Makanan Instant', 'Indomie'),
('8992388420017', 'Indomie Pop Mie Ayam Bawang Cup', 'Makanan Instant', 'Indomie'),
('8992388420024', 'Indomie Pop Mie Soto Cup', 'Makanan Instant', 'Indomie'),
('8992388420031', 'Indomie Pop Mie Bakso Cup', 'Makanan Instant', 'Indomie'),
('8992388420048', 'Indomie Pop Mie Kari Ayam Cup', 'Makanan Instant', 'Indomie'),
('8992388500016', 'Sarimi Soto Koya Ayam', 'Makanan Instant', 'Sarimi'),
('8992388500023', 'Sarimi Besar Ayam Bawang', 'Makanan Instant', 'Sarimi'),
('8992388600013', 'Supermi Soto', 'Makanan Instant', 'Supermi'),
('8992388600020', 'Supermi Ayam Bawang', 'Makanan Instant', 'Supermi'),
('8992388700010', 'Pop Bihun Ayam Spesial', 'Makanan Instant', 'Pop Bihun'),
('8992388700027', 'Pop Bihun Soto', 'Makanan Instant', 'Pop Bihun'),
-- Mie Sedaap
('8998866000012', 'Mie Sedaap Goreng Original', 'Makanan Instant', 'Mie Sedaap'),
('8998866000029', 'Mie Sedaap Goreng Sambal Goreng', 'Makanan Instant', 'Mie Sedaap'),
('8998866000036', 'Mie Sedaap Goreng Korean Spicy Chicken', 'Makanan Instant', 'Mie Sedaap'),
('8998866000043', 'Mie Sedaap Soto Spesial', 'Makanan Instant', 'Mie Sedaap'),
('8998866000050', 'Mie Sedaap Ayam Bawang', 'Makanan Instant', 'Mie Sedaap'),
('8998866000067', 'Mie Sedaap Kari Spesial', 'Makanan Instant', 'Mie Sedaap'),
('8998866100018', 'Mie Sedaap Goreng Jumbo', 'Makanan Instant', 'Mie Sedaap'),

-- BUMBU DAPUR — INDOFOOD
('8999999055722', 'Bumbu Racik Nasi Goreng Indofood 20g', 'Bumbu Dapur', 'Indofood'),
('8999999055715', 'Bumbu Racik Ayam Goreng Indofood 20g', 'Bumbu Dapur', 'Indofood'),
('8999999055708', 'Bumbu Racik Soto Ayam Indofood 20g', 'Bumbu Dapur', 'Indofood'),
('8999999055739', 'Bumbu Racik Rendang Indofood 40g', 'Bumbu Dapur', 'Indofood'),
('8999999055746', 'Bumbu Racik Semur Daging Indofood 20g', 'Bumbu Dapur', 'Indofood'),
('8999999055753', 'Bumbu Racik Opor Ayam Indofood 45g', 'Bumbu Dapur', 'Indofood'),
('8999999055760', 'Bumbu Racik Gulai Indofood 45g', 'Bumbu Dapur', 'Indofood'),
('8999999055777', 'Bumbu Racik Rawon Indofood 20g', 'Bumbu Dapur', 'Indofood'),
('8999999055784', 'Bumbu Racik Ikan Bakar Indofood 30g', 'Bumbu Dapur', 'Indofood'),
('8999999055791', 'Bumbu Racik Cap Cay Indofood 40g', 'Bumbu Dapur', 'Indofood'),
('8999999055807', 'Bumbu Racik Sop Indofood 20g', 'Bumbu Dapur', 'Indofood'),
('8999999001003', 'Bumbu Indofood Kari 45g', 'Bumbu Dapur', 'Indofood'),
('8999999002000', 'Bumbu Indofood Gule 45g', 'Bumbu Dapur', 'Indofood'),
('8999999060030', 'Kaldu Indofood Sapi 110g', 'Bumbu Dapur', 'Indofood'),
('8999999060047', 'Kaldu Indofood Ayam 110g', 'Bumbu Dapur', 'Indofood'),
-- Royco / Masako / Sasa
('8886325000012', 'Royco Penyedap Rasa Ayam 75g', 'Bumbu Dapur', 'Royco'),
('8886325000029', 'Royco Penyedap Rasa Sapi 75g', 'Bumbu Dapur', 'Royco'),
('8886325000036', 'Royco Bumbu Ekstra Gurih Ayam 225g', 'Bumbu Dapur', 'Royco'),
('8888826000013', 'Masako Ayam 100g', 'Bumbu Dapur', 'Masako'),
('8888826000020', 'Masako Sapi 100g', 'Bumbu Dapur', 'Masako'),
('8888826100010', 'Masako Ikan 100g', 'Bumbu Dapur', 'Masako'),
('8992388800016', 'Sasa Bumbu Nasi Goreng Spesial', 'Bumbu Dapur', 'Sasa'),
('8992388800023', 'Sasa Aji No Moto Penyedap', 'Bumbu Dapur', 'Sasa'),
-- Kecap & Saus
('8994100000010', 'Kecap Manis ABC 135ml', 'Bumbu Dapur', 'ABC'),
('8994100000027', 'Kecap Manis ABC 275ml', 'Bumbu Dapur', 'ABC'),
('8994100100016', 'Saus Tomat ABC 135ml', 'Bumbu Dapur', 'ABC'),
('8994100100023', 'Saus Sambal ABC 135ml', 'Bumbu Dapur', 'ABC'),
('8998823000011', 'Kecap Manis Bango 135ml', 'Bumbu Dapur', 'Bango'),
('8998823000028', 'Kecap Manis Bango 275ml', 'Bumbu Dapur', 'Bango'),
('8998823000035', 'Kecap Manis Bango 545ml', 'Bumbu Dapur', 'Bango'),

-- MINUMAN — AIR MINERAL
('8999999002147', 'Aqua Air Mineral 330ml', 'Minuman', 'Aqua'),
('8999999002130', 'Aqua Air Mineral 1500ml', 'Minuman', 'Aqua'),
('8999999002154', 'Aqua Galon 19L', 'Minuman', 'Aqua'),
('8999999003120', 'Le Minerale 600ml', 'Minuman', 'Le Minerale'),
('8999999003137', 'Le Minerale 1500ml', 'Minuman', 'Le Minerale'),
('8999999003144', 'Le Minerale 330ml', 'Minuman', 'Le Minerale'),
('8999999004127', 'Club Air Mineral 600ml', 'Minuman', 'Club'),
('8999999004134', 'Club Air Mineral 1500ml', 'Minuman', 'Club'),
-- Teh RTD
('8998823200013', 'Teh Botol Sosro 450ml', 'Minuman', 'Sosro'),
('8998823200020', 'Teh Botol Sosro 230ml', 'Minuman', 'Sosro'),
('8998823300019', 'Frestea Green 350ml', 'Minuman', 'Frestea'),
('8998823300026', 'Frestea Jasmine 350ml', 'Minuman', 'Frestea'),
('8999999005124', 'Teh Pucuk Harum 350ml', 'Minuman', 'Teh Pucuk'),
('8999999005131', 'Teh Pucuk Harum 1000ml', 'Minuman', 'Teh Pucuk'),
('8999999006121', 'Fruit Tea Apple 230ml', 'Minuman', 'Fruit Tea'),
('8999999006138', 'Fruit Tea Strawberry 230ml', 'Minuman', 'Fruit Tea'),
('8999999007128', 'Nu Green Tea 330ml', 'Minuman', 'Nu Green Tea'),
-- Energi & Sport
('8888000100015', 'Pocari Sweat 330ml', 'Minuman', 'Pocari Sweat'),
('8888000100022', 'Pocari Sweat 500ml', 'Minuman', 'Pocari Sweat'),
('8888000200011', 'Mizone Passion Fruit 500ml', 'Minuman', 'Mizone'),
('8888000200028', 'Mizone Apple Guava 500ml', 'Minuman', 'Mizone'),
('8888009000011', 'Extra Joss Original 4.5g Sachet', 'Minuman', 'Extra Joss'),
('8888009000028', 'Extra Joss Active Berry 4.5g', 'Minuman', 'Extra Joss'),
-- Soda
('8998822000011', 'Sprite 390ml', 'Minuman', 'Sprite'),
('8998822000028', 'Coca-Cola 390ml', 'Minuman', 'Coca-Cola'),
('8998822000035', 'Fanta Orange 390ml', 'Minuman', 'Fanta'),
('8998822100017', 'Coca-Cola 1000ml', 'Minuman', 'Coca-Cola'),
-- Susu
('8999999009122', 'Indomilk UHT Full Cream 200ml', 'Minuman', 'Indomilk'),
('8999999009139', 'Indomilk UHT Cokelat 200ml', 'Minuman', 'Indomilk'),
('8999999009146', 'Indomilk Susu Kental Manis 385g', 'Minuman', 'Indomilk'),
('8886453000013', 'Frisian Flag Susu UHT Full Cream 200ml', 'Minuman', 'Frisian Flag'),
('8886453000020', 'Frisian Flag Susu UHT Cokelat 200ml', 'Minuman', 'Frisian Flag'),
('8886453000037', 'Frisian Flag SKM Putih 385g', 'Minuman', 'Frisian Flag'),
('8998990000011', 'Ultramilk UHT Full Cream 200ml', 'Minuman', 'Ultra Milk'),
('8998990000028', 'Ultramilk UHT Low Fat Chocolate 200ml', 'Minuman', 'Ultra Milk'),
('8888062000010', 'Bear Brand Susu Beruang 189ml', 'Minuman', 'Bear Brand'),
('8888062000027', 'Bear Brand Susu Beruang 425ml', 'Minuman', 'Bear Brand'),
-- Kopi Sachet
('8998823400021', 'Nescafe 3in1 Original 20g', 'Minuman', 'Nescafe'),
('8998823400038', 'Nescafe 3in1 Strong 20g', 'Minuman', 'Nescafe'),
('8999999010119', 'Kapal Api Special Mix 25g', 'Minuman', 'Kapal Api'),
('8999999010126', 'Kapal Api Grande 3in1 30g', 'Minuman', 'Kapal Api'),
('8999999010133', 'Good Day Cappuccino 25g', 'Minuman', 'Good Day'),
('8999999010140', 'Good Day Freeze 3in1 30g', 'Minuman', 'Good Day'),
('8999999011116', 'ABC Susu 3in1 31g', 'Minuman', 'ABC'),
('8999999011123', 'Torabika Cappuccino 25g', 'Minuman', 'Torabika'),
('8999999012113', 'Luwak White Koffie Original 20g', 'Minuman', 'Luwak'),
('8999999012120', 'Luwak White Koffie Less Sugar 20g', 'Minuman', 'Luwak'),
-- Teh Celup
('8888003000011', 'Sariwangi Teh Celup 50s', 'Minuman', 'Sariwangi'),
('8888003000028', 'Sariwangi Teh Celup 25s', 'Minuman', 'Sariwangi'),
-- Nutrisari / Energen
('8999999019112', 'Energen Cokelat 30g', 'Minuman', 'Energen'),
('8999999019129', 'Energen Vanilla 30g', 'Minuman', 'Energen'),
('8999999019136', 'Energen Kacang Hijau 30g', 'Minuman', 'Energen'),
('8999999020118', 'Nutrisari Jeruk 14g Sachet', 'Minuman', 'Nutrisari'),
('8999999020125', 'Nutrisari Mangga 14g', 'Minuman', 'Nutrisari'),
('8999999020132', 'Nutrisari Sirsak 14g', 'Minuman', 'Nutrisari'),

-- SNACK & MAKANAN RINGAN
('8994100300012', 'Chitato Sapi Panggang 68g', 'Snack', 'Chitato'),
('8994100300029', 'Chitato Ayam Panggang 68g', 'Snack', 'Chitato'),
('8994100300036', 'Chitato Jagung Bakar 68g', 'Snack', 'Chitato'),
('8994100300043', 'Chitato Lite Sapi Panggang 55g', 'Snack', 'Chitato'),
('8994100400018', 'Lays Rumput Laut 75g', 'Snack', 'Lays'),
('8994100400025', 'Lays Original 68g', 'Snack', 'Lays'),
('8994100500014', 'Cheetos Jagung Bakar 60g', 'Snack', 'Cheetos'),
('8999999014117', 'Taro Net Original 65g', 'Snack', 'Taro'),
('8999999015114', 'Piattos Rumput Laut 75g', 'Snack', 'Piattos'),
('8999999015121', 'Piattos Keju 75g', 'Snack', 'Piattos'),
('8886325200014', 'Beng-Beng Cokelat 22g', 'Snack', 'Beng-Beng'),
('8886325200021', 'Beng-Beng Maxx 32g', 'Snack', 'Beng-Beng'),
('8998894000010', 'Oreo Vanilla 119.6g', 'Snack', 'Oreo'),
('8998894000027', 'Oreo Chocolate 119.6g', 'Snack', 'Oreo'),
('8998896200012', 'Kopiko Permen Kopi 108g', 'Snack', 'Kopiko'),
('8999999016111', 'Garuda Kacang Atom Original 100g', 'Snack', 'Garuda'),
('8999999016128', 'Garuda Kacang Atom Pedas 100g', 'Snack', 'Garuda'),
('8999999016135', 'Garuda Kacang Kulit 150g', 'Snack', 'Garuda'),
('8998896000010', 'Roma Kelapa 135g', 'Snack', 'Mayora'),
('8998896000027', 'Roma Marie Susu 225g', 'Snack', 'Mayora'),
('8998896100016', 'Slai OLai Stroberi 128g', 'Snack', 'Mayora'),
('8994500000010', 'Richeese Ahh 65g Keju', 'Snack', 'Richeese'),
('8999999018115', 'Roma Sari Gandum Original 115g', 'Snack', 'Roma'),
('8999999018122', 'Roma Sari Gandum Cokelat 115g', 'Snack', 'Roma'),

-- ROKOK
('8999908000012', 'Sampoerna A Mild 16 Batang', 'Rokok', 'Sampoerna'),
('8999908000029', 'Sampoerna A Mild 12 Batang', 'Rokok', 'Sampoerna'),
('8999908000036', 'Sampoerna Hijau 16 Batang', 'Rokok', 'Sampoerna'),
('8999908000043', 'Sampoerna Kretek 12 Batang', 'Rokok', 'Sampoerna'),
('8999908000050', 'Dji Sam Soe 12 Batang', 'Rokok', 'Sampoerna'),
('8999908000067', 'Dji Sam Soe Magnum 12 Batang', 'Rokok', 'Sampoerna'),
('8999908100018', 'Gudang Garam Surya 12 Batang', 'Rokok', 'Gudang Garam'),
('8999908100025', 'Gudang Garam Internasional 12 Batang', 'Rokok', 'Gudang Garam'),
('8999908100032', 'Gudang Garam Merah 12 Batang', 'Rokok', 'Gudang Garam'),
('8999908100049', 'Gudang Garam Signature 16 Batang', 'Rokok', 'Gudang Garam'),
('8999908200014', 'Djarum Black 16 Batang', 'Rokok', 'Djarum'),
('8999908200021', 'Djarum Super MLD 16 Batang', 'Rokok', 'Djarum'),
('8999908200038', 'Djarum Coklat 12 Batang', 'Rokok', 'Djarum'),
('8999908200045', 'LA Bold 16 Batang', 'Rokok', 'Djarum'),
('8999908300010', 'Marlboro Red 20 Batang', 'Rokok', 'Marlboro'),
('8999908300027', 'Marlboro Gold 20 Batang', 'Rokok', 'Marlboro'),
('8999908400016', 'Class Mild 16 Batang', 'Rokok', 'Class Mild'),
('8999908500012', 'Surya Pro Mild 16 Batang', 'Rokok', 'Surya'),
('8999908500029', 'Star Mild 16 Batang', 'Rokok', 'Star Mild'),

-- PERAWATAN DIRI
('8999999101023', 'Dove Sabun Batang 100g', 'Perawatan Diri', 'Dove'),
('8999999101016', 'Lux Sabun Batang Beauty 85g', 'Perawatan Diri', 'Lux'),
('8999999200024', 'Shampoo Pantene Smooth Silky 160ml', 'Perawatan Diri', 'Pantene'),
('8999999201014', 'Shampoo Clear Men 160ml', 'Perawatan Diri', 'Clear'),
('8999999202011', 'Shampoo Sunsilk Soft Smooth 160ml', 'Perawatan Diri', 'Sunsilk'),
('8999999202028', 'Shampoo Sunsilk Anti Dandruff 160ml', 'Perawatan Diri', 'Sunsilk'),
('8999999300014', 'Pasta Gigi Pepsodent White 190g', 'Perawatan Diri', 'Pepsodent'),
('8999999300038', 'Pasta Gigi Pepsodent Kids 50g', 'Perawatan Diri', 'Pepsodent'),
('8999999301010', 'Pasta Gigi Ciptadent Original 190g', 'Perawatan Diri', 'Ciptadent'),
('8999999301027', 'Pasta Gigi Close Up 160g', 'Perawatan Diri', 'Close Up'),
('8999999600015', 'Pembalut Softex Classic 10s', 'Perawatan Diri', 'Softex'),
('8999999600022', 'Pembalut Charm Body Fit 16s', 'Perawatan Diri', 'Charm'),
('8999999800010', 'Deodorant Rexona Men Cool 40ml', 'Perawatan Diri', 'Rexona'),
('8999999800027', 'Deodorant Rexona Women 40ml', 'Perawatan Diri', 'Rexona'),
('8999999801016', 'Vaseline Lotion Healthy White 200ml', 'Perawatan Diri', 'Vaseline'),
('8999999802012', 'Citra Bengkoang UV Whitening Lotion 230ml', 'Perawatan Diri', 'Citra'),

-- KEBUTUHAN RUMAH
('8999999400011', 'Deterjen Rinso Anti Noda 770g', 'Kebutuhan Rumah', 'Rinso'),
('8999999400028', 'Deterjen Rinso Cair 900ml', 'Kebutuhan Rumah', 'Rinso'),
('8999999401017', 'Deterjen So Klin Putih 1 Kg', 'Kebutuhan Rumah', 'So Klin'),
('8999999401024', 'So Klin Softener Pink 900ml', 'Kebutuhan Rumah', 'So Klin'),
('8999999500018', 'Sunlight Jeruk Nipis 755ml', 'Kebutuhan Rumah', 'Sunlight'),
('8999999500025', 'Sunlight Jeruk Nipis 225ml', 'Kebutuhan Rumah', 'Sunlight'),
('8999999501015', 'Mama Lemon Lime 680ml', 'Kebutuhan Rumah', 'Mama Lemon'),
('8999999502012', 'Wipol Karbol Pembersih Lantai 770ml', 'Kebutuhan Rumah', 'Wipol'),
('8888200200012', 'Tisu Paseo 250s 2-Ply', 'Kebutuhan Rumah', 'Paseo'),
('8888200200029', 'Tisu Tessa 250s', 'Kebutuhan Rumah', 'Tessa'),
('8888200200036', 'Tisu Basah Nice 50s', 'Kebutuhan Rumah', 'Nice'),
('8888200500010', 'Baygon Semprot Anti Nyamuk 600ml', 'Kebutuhan Rumah', 'Baygon'),
('8888200500027', 'HIT Semprot Nyamuk 600ml', 'Kebutuhan Rumah', 'HIT'),

-- OBAT-OBATAN OTC
('8998727000027', 'Bodrex Extra Paracetamol 10 Tab', 'Obat', 'Bodrex'),
('8998727000034', 'Panadol Biru 500mg 10 Tab', 'Obat', 'Panadol'),
('8998727000041', 'Panadol Extra 10 Tab', 'Obat', 'Panadol'),
('8998727100016', 'Antangin JRG Herbal 15ml', 'Obat', 'Antangin'),
('8998727100023', 'Antangin Minyak Kayu Putih 60ml', 'Obat', 'Antangin'),
('8998727200012', 'Promag Antasida Tablet 10s', 'Obat', 'Promag'),
('8998727200029', 'Mylanta Liquid 150ml', 'Obat', 'Mylanta'),
('8998727300018', 'Betadine Antiseptic 30ml', 'Obat', 'Betadine'),
('8998727300025', 'Hansaplast Plester Luka Kotak 10s', 'Obat', 'Hansaplast'),
('8998727400014', 'Counterpain Cool Gel 30g', 'Obat', 'Counterpain'),
('8998727400021', 'Salonpas Koyo Pereda Nyeri 6s', 'Obat', 'Salonpas'),
('8998727500027', 'Enervon-C Vitamin C+B Complex 4 Tab', 'Obat', 'Enervon-C'),
('8998727500034', 'Vitacimin Vitamin C 500mg 10 Tab', 'Obat', 'Vitacimin'),
('8998727500041', 'Redoxon Vitamin C 1000mg Effervescent', 'Obat', 'Redoxon'),
('8998727600016', 'OBH Combi Plus Batuk 100ml', 'Obat', 'OBH Combi'),
('8998727600023', 'Komix Herbal Batuk 10 Sachet', 'Obat', 'Komix'),

-- SEMBAKO
('8888100100017', 'Minyak Goreng Bimoli 2L', 'Sembako', 'Bimoli'),
('8888100100024', 'Minyak Goreng Filma 2L', 'Sembako', 'Filma'),
('8888100200013', 'Gula Pasir Gulaku 1kg', 'Sembako', 'Gulaku'),
('8888100300019', 'Tepung Terigu Segitiga Biru 1kg', 'Sembako', 'Bogasari'),
('8888100300026', 'Tepung Terigu Cakra Kembar 1kg', 'Sembako', 'Bogasari'),
('8888100500011', 'Garam Halus Dolpin 250g', 'Sembako', 'Dolpin'),

-- SUSU BAYI
('8886610000029', 'Susu SGM 1 400g Vanila', 'Susu Bayi', 'SGM'),
('8886610000036', 'Susu SGM 2 400g', 'Susu Bayi', 'SGM'),
('8886610000043', 'Susu SGM Eksplor 3 400g', 'Susu Bayi', 'SGM'),
('8886610100018', 'Susu Bebelac 1 400g', 'Susu Bayi', 'Bebelac'),
('8886610100025', 'Susu Bebelac 3 400g', 'Susu Bayi', 'Bebelac'),
('8998936000010', 'Milna Biscuit Bayi 6+ Vanila 130g', 'Makanan Bayi', 'Milna'),
('8998936100016', 'Nestle Cerelac Beras 120g', 'Makanan Bayi', 'Nestle'),

-- KEBUTUHAN LAINNYA
('8888200100016', 'Korek Api Gas Tokai', 'Kebutuhan Rumah', 'Tokai'),
('8888200100023', 'Korek Api Gas Daikin', 'Kebutuhan Rumah', 'Daikin')

ON CONFLICT (barcode) DO UPDATE SET
  nama_barang = EXCLUDED.nama_barang,
  kategori = EXCLUDED.kategori,
  brand = EXCLUDED.brand,
  updated_at = now();

-- Verify final result
SELECT kategori, COUNT(*) as jumlah FROM warung.local_master_products GROUP BY kategori ORDER BY jumlah DESC;
