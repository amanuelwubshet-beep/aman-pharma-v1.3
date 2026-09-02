const express = require('express');
const multer = require('multer');
const path = require('path');
const { getDb, markDirty } = require('../db');
const { adminRequired } = require('./auth');
const storage = require('../storage');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

const newsStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, 'news-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + ext);
  }
});

const newsUpload = multer({
  storage: newsStorage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowedImages = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
    const allowedVideos = ['.mp4', '.webm', '.ogg', '.mov'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedImages.includes(ext) || allowedVideos.includes(ext)) cb(null, true);
    else cb(new Error('Only images (JPG, PNG, GIF, WebP) and videos (MP4, WebM, OGG, MOV) are allowed'));
  }
});

const router = express.Router();

const TYPE_DESCRIPTIONS = { article: 'Article', photo: 'Photo', video: 'Video' };

function validateType(type) {
  return type === 'article' || type === 'photo' || type === 'video';
}

function rowsToObjects(result) {
  const cols = ['id', 'type', 'title', 'body', 'media', 'created_at'];
  return result[0] ? result[0].values.map(r => {
    const obj = {};
    r.forEach((v, i) => obj[cols[i]] = v);
    return obj;
  }) : [];
}

async function getNewsItem(db, id) {
  const res = db.exec(`SELECT * FROM news WHERE id = ?`, [id]);
  const list = rowsToObjects(res);
  return list[0] || null;
}

router.get('/', async (_req, res) => {
  try {
    const db = await getDb();
    const result = db.exec(`SELECT * FROM news ORDER BY id DESC`);
    const items = rowsToObjects(result);
    for (const it of items) {
      it.mediaUrls = await storage.parseMediaToUrls(it.media);
    }
    res.json(items);
  } catch (err) {
    console.error('List news error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const db = await getDb();
    const item = await getNewsItem(db, req.params.id);
    if (!item) return res.status(404).json({ error: 'News item not found' });
    item.mediaUrls = await storage.parseMediaToUrls(item.media);
    res.json(item);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/', adminRequired, newsUpload.array('media', 8), async (req, res) => {
  try {
    const type = (req.body.type || '').toLowerCase();
    const title = (req.body.title || '').trim();
    const body = (req.body.body || '').trim();
    const videoUrl = (req.body.videoUrl || '').trim();

    if (!validateType(type)) {
      return res.status(400).json({ error: 'Type must be one of: article, photo, video' });
    }
    if (!title || typeof title !== 'string') {
      return res.status(400).json({ error: 'Title is required' });
    }
    if (title.length > 200) {
      return res.status(400).json({ error: 'Title max 200 characters' });
    }
    if (body.length > 5000) {
      return res.status(400).json({ error: 'Body max 5000 characters' });
    }
    if (videoUrl && videoUrl.length > 1000) {
      return res.status(400).json({ error: 'Video URL max 1000 characters' });
    }

    const uploaded = [];
    if (req.files && req.files.length) {
      for (const f of req.files) {
        uploaded.push(await storage.uploadFromDisk(f));
      }
    }
    let media;
    if (type === 'video') {
      const parts = [];
      if (videoUrl) parts.push(videoUrl);
      if (uploaded.length) {
        uploaded.forEach(u => parts.push(u.replace(/^\/?uploads\//, '')));
      }
      media = parts.join(',');
    } else {
      media = uploaded.concat(videoUrl ? [videoUrl] : []).join(',');
    }

    if (!media) {
      return res.status(400).json({ error: 'Please upload a file or provide a media/video URL' });
    }

    const db = await getDb();
    db.run(`INSERT INTO news (type, title, body, media) VALUES (?, ?, ?, ?)`, [type, title, body, media]);
    markDirty();
    const idResult = db.exec(`SELECT MAX(id) FROM news`);
    const id = idResult[0] && idResult[0].values[0] ? idResult[0].values[0][0] : 0;
    res.status(201).json({ message: 'News created', id });
  } catch (err) {
    console.error('Create news error:', err);
    if (err.message && err.message.includes('Only')) {
      return res.status(400).json({ error: err.message });
    }
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/:id', adminRequired, newsUpload.array('media', 8), async (req, res) => {
  try {
    const { type, title, body, media } = req.body;
    const item = await getNewsItem(await getDb(), req.params.id);
    if (!item) return res.status(404).json({ error: 'News item not found' });
    if (type != null && !validateType(String(type).toLowerCase())) {
      return res.status(400).json({ error: 'Type must be one of: article, photo, video' });
    }
    if (title != null && (!title || title.length > 200)) {
      return res.status(400).json({ error: 'Title must be a string with max 200 characters' });
    }
    if (body != null && String(body).length > 5000) {
      return res.status(400).json({ error: 'Body max 5000 characters' });
    }
    // If new files or a video URL were provided, upload them to build a new media list.
    let mediaValue = item.media;
    if ((req.files && req.files.length) || (req.body.videoUrl || '').toString().trim()) {
      const videoUrl = (req.body.videoUrl || '').toString().trim();
      const uploaded = [];
      if (req.files && req.files.length) {
        for (const f of req.files) {
          uploaded.push(await storage.uploadFromDisk(f));
        }
      }
      let combined;
      if (String(type || item.type).toLowerCase() === 'video') {
        const parts = [];
        if (videoUrl) parts.push(videoUrl);
        uploaded.forEach(u => parts.push(u.replace(/^\/?uploads\//, '')));
        combined = parts.join(',');
      } else {
        combined = uploaded.concat(videoUrl ? [videoUrl] : []).join(',');
      }
      mediaValue = combined;
    } else if (media != null) {
      mediaValue = media;
    }
    const db = await getDb();
    db.run(
      `UPDATE news SET type=?, title=?, body=?, media=? WHERE id=?`,
      [
        type != null ? String(type).toLowerCase() : item.type,
        title != null ? title : item.title,
        body != null ? body : item.body,
        mediaValue,
        req.params.id
      ]
    );
    markDirty();
    res.json({ message: 'News updated' });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/:id', adminRequired, async (req, res) => {
  try {
    const db = await getDb();
    db.run(`DELETE FROM news WHERE id=?`, [req.params.id]);
    const modified = db.getRowsModified();
    markDirty();
    if (modified === 0) return res.status(404).json({ error: 'News item not found' });
    res.json({ message: 'News deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/', adminRequired, async (_req, res) => {
  try {
    const db = await getDb();
    db.run(`DELETE FROM news`);
    markDirty();
    res.json({ message: 'All news deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
