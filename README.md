# Perekam Forum Kenduri Cinta

Halaman web untuk merekam forum Kenduri Cinta, menyalin ucapan, menandai bunyi (tawa jamaah, tepuk tangan, musik, hujan), dan mengolah rekaman panjang menjadi transkrip untuk Juru Tulis Kenduri Cinta.

## Tab Rekam
- Audio disimpan otomatis per potongan 10 menit di perangkat (IndexedDB), aman untuk forum berjam-jam.
- Salin ucapan langsung (pengenal suara peramban) dan tandai bunyi (YAMNet/MediaPipe) bersifat opsional.

## Tab Olah rekaman
- Sumber: audio tersimpan dari perekam, atau file unggahan dari HP/perekam lain.
- Rekaman dipotong ±10 menit di titik paling hening, lalu ditranskripsi berurutan.
- Mesin: Groq (cloud, Whisper large v3, perlu kunci API sendiri) atau Whisper di perangkat (Transformers.js, gratis, lambat).
- Hasil: salin untuk Juru Tulis, unduh .txt atau .srt.

## Berkas
- `index.html` – tampilan
- `app.js` – perekam, penyimpanan, pengolahan
- `whisper-worker.js` – transkripsi di perangkat
