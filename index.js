const express = require('express');
const axios = require('axios');
require('dotenv').config(); // यदि आप .env इस्तेमाल करें

const app = express();
const PORT = process.env.PORT || 3000;

// ---------- कॉन्फ़िगरेशन ----------
const TARGET_BASE_URL = process.env.TARGET_BASE_URL || 'https://batuniversevg.lovable.app';
const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36',
  'Referer': 'https://batuniversevg.vercel.app/batch/68/subject/45570/chapter/45675',
};

// ---------- मिडलवेयर (लॉगिंग) ----------
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// ---------- प्रॉक्सी हैंडलर (सभी /api/public/cds/* के लिए) ----------
async function proxyToTarget(req, res) {
  try {
    const path = req.params[0] || ''; // /batches, /subjects, /chapters, आदि
    const targetUrl = `${TARGET_BASE_URL}/api/public/cds/${path}`;

    // क्वेरी पैरामीटर (पूरी तरह पास)
    const params = req.query;

    // अगर पाथ में 'video' है तो बाइनरी डेटा के लिए arraybuffer, वरना JSON
    const isVideo = path.includes('video');
    const responseType = isVideo ? 'arraybuffer' : 'json';

    const response = await axios({
      method: 'GET',
      url: targetUrl,
      params,
      headers: DEFAULT_HEADERS,
      responseType,
      timeout: 30000, // 30 सेकंड टाइमआउट
    });

    // मूल हेडर्स और स्टेटस कॉपी करें
    res.set(response.headers);
    res.status(response.status).send(response.data);
  } catch (error) {
    console.error('Proxy error:', error.message);
    if (error.response) {
      res.status(error.response.status).send(error.response.data);
    } else {
      res.status(500).json({ error: 'Internal Server Error', message: error.message });
    }
  }
}

// सभी /api/public/cds/* को प्रॉक्सी करें
app.get('/api/public/cds/*', proxyToTarget);

// ---------- सीरियल डेटा एंडपॉइंट (सब कुछ एक साथ) ----------
app.get('/api/serial-data', async (req, res) => {
  const { batch_id, subject_id, chapter_id, video_id, video_token } = req.query;

  // batch_id अनिवार्य
  if (!batch_id) {
    return res.status(400).json({ error: 'batch_id is required' });
  }

  try {
    // सभी प्रॉमिसेस को पैरेलल में चलाएँ
    const promises = [];

    // 1. बैचेस (हमेशा)
    promises.push(
      axios
        .get(`${TARGET_BASE_URL}/api/public/cds/batches?page=1&v=2`, { headers: DEFAULT_HEADERS })
        .then(r => ({ key: 'batches', data: r.data }))
        .catch(e => ({ key: 'batches', error: e.message }))
    );

    // 2. सब्जेक्ट्स (यदि subject_id मौजूद है)
    if (subject_id) {
      promises.push(
        axios
          .get(`${TARGET_BASE_URL}/api/public/cds/subjects?batch_id=${batch_id}`, { headers: DEFAULT_HEADERS })
          .then(r => ({ key: 'subjects', data: r.data }))
          .catch(e => ({ key: 'subjects', error: e.message }))
      );
    }

    // 3. चैप्टर्स (यदि subject_id और chapter_id दोनों हों)
    if (subject_id && chapter_id) {
      promises.push(
        axios
          .get(`${TARGET_BASE_URL}/api/public/cds/chapters?batch_id=${batch_id}&subject_id=${subject_id}`, { headers: DEFAULT_HEADERS })
          .then(r => ({ key: 'chapters', data: r.data }))
          .catch(e => ({ key: 'chapters', error: e.message }))
      );
    }

    // 4. लेक्चर्स (यदि subject_id और chapter_id हों)
    if (subject_id && chapter_id) {
      promises.push(
        axios
          .get(`${TARGET_BASE_URL}/api/public/cds/lectures?batch_id=${batch_id}&subject_id=${subject_id}&chapter_id=${chapter_id}&_v=5&_t=${Date.now()}`, { headers: DEFAULT_HEADERS })
          .then(r => ({ key: 'lectures', data: r.data }))
          .catch(e => ({ key: 'lectures', error: e.message }))
      );
    }

    // 5. वीडियो (यदि video_id और video_token हों) – बाइनरी डेटा को base64 में बदलें
    if (video_id && video_token) {
      promises.push(
        axios({
          method: 'GET',
          url: `${TARGET_BASE_URL}/api/public/cds/video`,
          params: { batch_id, subject_id, chapter_id, video_id, video_token },
          headers: DEFAULT_HEADERS,
          responseType: 'arraybuffer',
          timeout: 30000,
        })
          .then(r => ({ key: 'video', data: r.data.toString('base64') }))
          .catch(e => ({ key: 'video', error: e.message }))
      );
    }

    // सभी प्रॉमिसेस को पूरा होने दें
    const results = await Promise.all(promises);

    // रिज़ल्ट को एक ऑब्जेक्ट में बदलें
    const responseData = {};
    results.forEach(item => {
      responseData[item.key] = item.error ? { error: item.error } : item.data;
    });

    // मेटाडेटा भी जोड़ें (अतिरिक्त जानकारी)
    responseData._meta = {
      batch_id,
      subject_id: subject_id || null,
      chapter_id: chapter_id || null,
      video_id: video_id || null,
      video_token_provided: !!video_token,
      timestamp: new Date().toISOString(),
    };

    res.json(responseData);
  } catch (error) {
    console.error('Serial data error:', error);
    res.status(500).json({ error: 'Failed to fetch serial data', details: error.message });
  }
});

// ---------- हेल्थ चेक / रूट ----------
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'bat-proxy', timestamp: new Date().toISOString() });
});

app.get('/', (req, res) => {
  res.json({
    service: 'Bat Universe API Proxy',
    endpoints: {
      proxy: '/api/public/cds/*',
      serial: '/api/serial-data?batch_id=68&subject_id=45570&chapter_id=45675&video_id=174528&video_token=...',
      health: '/health',
    },
    documentation: 'https://github.com/your-repo (यदि हो)',
  });
});

// ---------- सर्वर चालू करना (सिर्फ लोकल डेवलपमेंट के लिए) ----------
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`✅ Proxy server running on port ${PORT}`);
  });
}

module.exports = app; // Vercel के लिए export
