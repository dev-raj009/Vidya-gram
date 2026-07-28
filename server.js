const express = require('express');
const axios = require('axios');
const { URL } = require('url');

const app = express();
const PORT = process.env.PORT || 3000;

// Base URL of the original API
const TARGET_BASE_URL = process.env.TARGET_BASE_URL || 'https://batuniversevg.lovable.app';
const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36',
  'Referer': 'https://batuniversevg.vercel.app/batch/68/subject/45570/chapter/45675'
};

// Logger middleware
app.use((req, res, next) => {
  console.log(`${req.method} ${req.url}`);
  next();
});

// Proxy handler
async function proxyToTarget(req, res) {
  try {
    // Extract the path after /api/public/cds/
    const path = req.params[0] || '';
    const targetUrl = `${TARGET_BASE_URL}/api/public/cds/${path}`;
    
    // Query parameters
    const params = req.query;
    
    // Determine response type based on request path (video might be binary)
    // We can check if path includes 'video' to use arraybuffer, else json
    const isVideo = path.includes('video');
    
    const response = await axios({
      method: 'GET',
      url: targetUrl,
      params: params,
      headers: DEFAULT_HEADERS,
      responseType: isVideo ? 'arraybuffer' : 'json',
      // increase timeout
      timeout: 30000
    });

    // Copy headers
    res.set(response.headers);
    res.status(response.status).send(response.data);
  } catch (error) {
    console.error('Proxy error:', error.message);
    if (error.response) {
      // Forward error response
      res.status(error.response.status).send(error.response.data);
    } else {
      res.status(500).json({ error: 'Internal Server Error', message: error.message });
    }
  }
}

// Proxy all /api/public/cds/* endpoints
app.get('/api/public/cds/*', proxyToTarget);

// --- Serial Data Endpoint ---
app.get('/api/serial-data', async (req, res) => {
  const { batch_id, subject_id, chapter_id, video_id, video_token } = req.query;

  if (!batch_id) {
    return res.status(400).json({ error: 'batch_id is required' });
  }

  try {
    // Fetch all in parallel
    const requests = [];

    // 1. batches
    requests.push(
      axios.get(`${TARGET_BASE_URL}/api/public/cds/batches?page=1&v=2`, { headers: DEFAULT_HEADERS })
        .then(r => ({ key: 'batches', data: r.data }))
        .catch(e => ({ key: 'batches', error: e.message }))
    );

    // 2. subjects if subject_id provided
    if (subject_id) {
      requests.push(
        axios.get(`${TARGET_BASE_URL}/api/public/cds/subjects?batch_id=${batch_id}`, { headers: DEFAULT_HEADERS })
          .then(r => ({ key: 'subjects', data: r.data }))
          .catch(e => ({ key: 'subjects', error: e.message }))
      );
    }

    // 3. chapters if subject_id and chapter_id
    if (subject_id && chapter_id) {
      requests.push(
        axios.get(`${TARGET_BASE_URL}/api/public/cds/chapters?batch_id=${batch_id}&subject_id=${subject_id}`, { headers: DEFAULT_HEADERS })
          .then(r => ({ key: 'chapters', data: r.data }))
          .catch(e => ({ key: 'chapters', error: e.message }))
      );
    }

    // 4. lectures if subject_id and chapter_id
    if (subject_id && chapter_id) {
      requests.push(
        axios.get(`${TARGET_BASE_URL}/api/public/cds/lectures?batch_id=${batch_id}&subject_id=${subject_id}&chapter_id=${chapter_id}&_v=5&_t=${Date.now()}`, { headers: DEFAULT_HEADERS })
          .then(r => ({ key: 'lectures', data: r.data }))
          .catch(e => ({ key: 'lectures', error: e.message }))
      );
    }

    // 5. video if video_id and video_token
    if (video_id && video_token) {
      requests.push(
        axios({
          method: 'GET',
          url: `${TARGET_BASE_URL}/api/public/cds/video`,
          params: { batch_id, subject_id, chapter_id, video_id, video_token },
          headers: DEFAULT_HEADERS,
          responseType: 'arraybuffer',
          timeout: 30000
        })
          .then(r => ({ key: 'video', data: r.data.toString('base64') }))
          .catch(e => ({ key: 'video', error: e.message }))
      );
    }

    // Wait for all
    const results = await Promise.all(requests);

    // Build response object
    const responseData = {};
    results.forEach(item => {
      if (item.error) {
        responseData[item.key] = { error: item.error };
      } else {
        responseData[item.key] = item.data;
      }
    });

    // Also include metadata about the request
    responseData._meta = {
      batch_id,
      subject_id,
      chapter_id,
      video_id,
      video_token: video_token ? 'provided' : 'not provided',
      timestamp: new Date().toISOString()
    };

    res.json(responseData);
  } catch (error) {
    console.error('Serial data error:', error);
    res.status(500).json({ error: 'Failed to fetch serial data', details: error.message });
  }
});

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'bat-proxy', timestamp: new Date().toISOString() });
});

// Root
app.get('/', (req, res) => {
  res.json({ message: 'Bat Universe Proxy API', endpoints: ['/api/public/cds/*', '/api/serial-data', '/health'] });
});

// Start server if not in Vercel
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

module.exports = app;
