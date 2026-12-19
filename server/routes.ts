import type { Express, Request, Response } from "express";
import express from "express";
import { createServer, type IncomingMessage, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { storage } from "./storage";
import { jupyterBridge } from "./jupyter-bridge";
import { localRequest } from "./local-only";
import multer from "multer";
import path from "path";
import fs from "fs";
import googleDriveRoutes from "./routes/google-drive";
import voiceRoutes from "./routes/voice";
import packageManagerRoutes from "./routes/package-manager";

// Configure multer for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024, // 20MB max file size - increased for larger data files
  },
  fileFilter: (_req, file, cb) => {
    // Accept .ipynb, .py, .csv, .xlsx, .xls, .pdf, and common image files
    const ext = path.extname(file.originalname).toLowerCase();
    const allowed = new Set(['.ipynb', '.py', '.csv', '.xlsx', '.xls', '.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
    if (!allowed.has(ext)) {
      return cb(new Error('Only .ipynb, .py, .csv, .xlsx, .xls, .pdf and image files (.png, .jpg, .jpeg, .gif, .webp, .svg) are allowed'));
    }
    cb(null, true);
  },
});

// Create upload directory if it doesn't exist
const UPLOAD_DIR = path.join(process.cwd(), 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

function rejectWebSocketUpgrade(socket: any) {
  socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
  socket.destroy();
}


export async function registerRoutes(app: Express): Promise<Server> {
  const httpServer = createServer(app);

  // Create a WebSocket server but handle errors gracefully
  let wss: WebSocketServer | null = null;

  // We'll initialize the WebSocketServer later, after the HTTP server is listening

  app.use('/api/google-drive', googleDriveRoutes);
  app.use('/api/voice', voiceRoutes);
  app.use('/api/packages', packageManagerRoutes);
  // List all notebooks
  app.get('/api/notebooks', async (req, res) => {
    try {
      const notebooks = await storage.getAllNotebooks();
      res.json(notebooks);
    } catch (error) {
      res.status(500).json({ error: 'Failed to fetch notebooks' });
    }
  });

  // Get recent notebooks - MUST be before :id route to avoid matching "recent" as an ID
  app.get('/api/notebooks/recent', async (req, res) => {
    try {
      const notebooks = await storage.getRecentNotebooks(5);
      res.json(notebooks);
    } catch (error) {
      res.status(500).json({ error: 'Failed to fetch recent notebooks' });
    }
  });

  // Get a specific notebook by ID
  app.get('/api/notebooks/:id', async (req, res) => {
    try {
      const notebookId = parseInt(req.params.id, 10);

      // Validate the ID is a number
      if (isNaN(notebookId)) {
        return res.status(400).json({ error: 'Invalid notebook ID format' });
      }

      const notebook = await storage.getNotebook(notebookId);

      if (!notebook) {
        console.error(`Notebook with ID ${notebookId} not found`);
        return res.status(404).json({ error: 'Notebook not found' });
      }

      console.log(`✅ Retrieved notebook with ID: ${notebookId}`);
      res.json(notebook);
    } catch (error) {
      console.error('Failed to retrieve notebook:', error);
      res.status(500).json({ error: 'Failed to retrieve notebook' });
    }
  });

  // List uploaded files
  app.get('/api/files', async (req, res) => {
    try {
      // Read the uploads directory
      const files = fs.readdirSync(UPLOAD_DIR)
        .filter(file => {
          // Filter out hidden files and directories
          const filePath = path.join(UPLOAD_DIR, file);
          return fs.statSync(filePath).isFile() && !file.startsWith('.');
        })
        .map(file => {
          const filePath = path.join(UPLOAD_DIR, file);
          const stats = fs.statSync(filePath);
          return {
            name: file,
            path: file, // Colab-style: just the filename
            localPath: `uploads/${file}`,
            fullPath: `/uploads/${file}`, // Keep full path for internal use
            size: stats.size,
            type: path.extname(file).substring(1),
            uploaded: stats.mtime
          };
        });

      res.json(files);
    } catch (error) {
      console.error('Error fetching files:', error);
      res.status(500).json({ error: 'Failed to fetch files' });
    }
  });

  // General file upload endpoint
  app.post('/api/files/upload', (req, res) => {
    // Use multer to handle file upload
    upload.single('file')(req, res, async (err) => {
      if (err) {
        // Handle multer errors and return proper JSON
        console.error('Multer error:', err);
        return res.status(400).json({
          error: err.message || 'File upload error'
        });
      }

      try {
        if (!req.file) {
          return res.status(400).json({ error: 'No file uploaded' });
        }

        // Get file extension
        const fileExt = path.extname(req.file.originalname).toLowerCase();

        // Save file to uploads directory
        const filename = path.basename(req.file.originalname);
        const filePath = path.join(UPLOAD_DIR, filename);

        // Check for exact filename match
        if (fs.existsSync(filePath)) {
          return res.status(409).json({ error: 'A file with this name already exists.' });
        }

        // Special handling for CSV files to prevent duplication
        if (fileExt === '.csv') {
          // Check for similar filenames (e.g., "result.csv", "result (1).csv", etc.)
          const baseNameMatch = filename.match(/^(.+?)(?:\s*\(\d+\))?\.([^.]+)$/i);
          if (baseNameMatch) {
            const baseName = baseNameMatch[1];
            const files = fs.readdirSync(UPLOAD_DIR);

            // Check if any existing files match the pattern
            const similarFiles = files.filter(file => {
              const similarMatch = file.match(new RegExp(`^${baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s*\\(\\d+\\))?\\.([^.]+)$`, 'i'));
              return similarMatch !== null;
            });

            if (similarFiles.length > 0) {
              // Found similar files - warn the user
              const existingFile = similarFiles[0];
              return res.status(409).json({
                error: `Similar file "${existingFile}" already exists. To avoid duplicates, please use a different filename.`,
                similarFiles
              });
            }
          }
        }

        fs.writeFileSync(filePath, req.file.buffer);

        // Define file info interface with optional notebookId
        interface FileInfo {
          name: string;
          originalName: string;
          path: string;
          localPath?: string;
          fullPath?: string; // Full path for internal use
          size: number;
          type: string;
          uploaded: Date;
          notebookId?: number; // Optional notebook ID for .ipynb files
        }

        // Return file information with Colab-style path
        const fileInfo: FileInfo = {
          name: filename,
          originalName: req.file.originalname,
          path: filename, // Just the filename for Colab-like experience
          localPath: `uploads/${filename}`,
          fullPath: `/uploads/${filename}`, // Keep full path for internal use
          size: req.file.size,
          type: fileExt.substring(1),
          uploaded: new Date()
        };

        // For notebook (.ipynb) files, register them in the notebook storage system
        if (fileExt === '.ipynb') {
          console.log(`Registering uploaded notebook: ${filename}`);
          try {
            // Read the notebook file content
            const notebookContent = JSON.parse(req.file.buffer.toString());

            // Extract cells from notebook content
            const cells = notebookContent.cells ? notebookContent.cells.map((cell: any) => ({
              type: cell.cell_type === 'code' ? 'code' : 'markdown',
              content: Array.isArray(cell.source) ? cell.source.join('') : cell.source || '',
              execution_state: 'idle',
              execution_count: null,
              outputs: []
            })) : [];

            // Create notebook record in storage
            const notebook = await storage.createNotebook({
              title: path.basename(filename, '.ipynb'),
              cells: cells,
              path: filename // Important: Store just the filename, not the full path
            });

            // Include notebook ID in response
            fileInfo.notebookId = notebook.id;
            console.log(`Successfully registered notebook with ID: ${notebook.id}`);
          } catch (notebookError: any) {
            console.error('Error registering notebook:', notebookError);
            // Don't fail the whole upload if notebook registration fails
          }
        }

        res.status(201).json(fileInfo);
      } catch (error: any) {
        console.error('Error uploading file:', error);
        res.status(500).json({ error: 'Failed to upload file: ' + error.message });
      }
    });
  });

  // Static file serving for uploaded files
  app.use('/uploads', express.static(UPLOAD_DIR, { setHeaders: res => res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'") }));

  // Create a new notebook
  app.post('/api/notebooks', async (req, res) => {
    try {
      const notebook = await storage.createNotebook(req.body);
      res.status(201).json(notebook);
    } catch (error) {
      res.status(500).json({ error: 'Failed to create notebook' });
    }
  });

  // Update a notebook
  app.put('/api/notebooks/:id', async (req, res) => {
    try {
      console.log('Updating notebook with ID:', req.params.id);
      console.log('Update request body:', JSON.stringify({
        id: req.body.id,
        title: req.body.title,
        cellsCount: req.body.cells?.length
      }));

      const notebook = await storage.updateNotebook(parseInt(req.params.id), req.body);
      if (!notebook) {
        return res.status(404).json({ error: 'Notebook not found' });
      }
      res.json(notebook);
    } catch (error) {
      console.error('Error updating notebook:', error);
      res.status(500).json({ error: 'Failed to update notebook' });
    }
  });

  // Delete a notebook
  app.delete('/api/notebooks/:id', async (req, res) => {
    try {
      const success = await storage.deleteNotebook(parseInt(req.params.id));
      if (!success) {
        return res.status(404).json({ error: 'Notebook not found' });
      }
      res.status(204).end();
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete notebook' });
    }
  });

  // Upload an .ipynb file
  app.post('/api/notebooks/upload', (req, res) => {
    upload.single('notebook')(req, res, (err) => {
      if (err) {
        // Handle multer errors and return proper JSON
        console.error('Multer error:', err);
        return res.status(400).json({
          error: err.message || 'File upload error'
        });
      }

      try {
        if (!req.file) {
          return res.status(400).json({ error: 'No file uploaded' });
        }

        // Parse the uploaded .ipynb file
        const fileContent = req.file.buffer.toString('utf-8');
        let notebookData;

        try {
          notebookData = JSON.parse(fileContent);
        } catch (parseError) {
          return res.status(400).json({ error: 'Invalid notebook format' });
        }

        // Extract cells and convert them to our format
        if (!notebookData.cells || !Array.isArray(notebookData.cells)) {
          return res.status(400).json({ error: 'Invalid notebook structure: missing cells array' });
        }

        // Create a new notebook with the basic info
        const fileName = req.file.originalname.replace('.ipynb', '');
        const title = fileName || 'Uploaded Notebook';

        // Convert cells to our format
        const cells = notebookData.cells.map((cell: any) => {
          // Default structure for a cell
          const convertedCell = {
            id: Math.random().toString(36).substring(2, 11),
            type: cell.cell_type === 'markdown' ? 'markdown' : 'code',
            content: cell.source ? (Array.isArray(cell.source) ? cell.source.join('') : cell.source) : '',
            execution_state: 'idle',
            execution_count: cell.execution_count || null,
            outputs: []
          };

          // Convert outputs if they exist and it's a code cell
          if (cell.cell_type === 'code' && cell.outputs && Array.isArray(cell.outputs)) {
            convertedCell.outputs = cell.outputs.map((output: any) => {
              // Handle different output types
              if (output.output_type === 'stream') {
                return {
                  id: Math.random().toString(36).substring(2, 11),
                  output_type: 'stream',
                  name: output.name || 'stdout',
                  text: Array.isArray(output.text) ? output.text : [output.text]
                };
              } else if (output.output_type === 'execute_result' || output.output_type === 'display_data') {
                return {
                  id: Math.random().toString(36).substring(2, 11),
                  output_type: output.output_type,
                  data: output.data || {},
                  execution_count: output.execution_count
                };
              } else if (output.output_type === 'error') {
                return {
                  id: Math.random().toString(36).substring(2, 11),
                  output_type: 'error',
                  ename: output.ename,
                  evalue: output.evalue,
                  traceback: output.traceback
                };
              }

              // Default fallback
              return {
                id: Math.random().toString(36).substring(2, 11),
                output_type: output.output_type,
                data: output.data || {}
              };
            });
          }

          return convertedCell;
        });

        // Create a notebook object
        const notebook = {
          title,
          cells,
          path: req.file.originalname
        };


        // Save the notebook
        storage.createNotebook(notebook)
          .then(savedNotebook => {
            res.status(201).json(savedNotebook);
          })
          .catch(error => {
            console.error('Error saving notebook:', error);
            res.status(500).json({ error: 'Failed to save uploaded notebook: ' + error.message });
          });
      } catch (error: any) {
        console.error('Error uploading notebook:', error);
        res.status(500).json({ error: 'Failed to upload notebook: ' + error.message });
      }
    });
  });

  // Delete a file by name
  app.delete('/api/files/:filename', (req, res) => {
    try {
      // Decode and sanitize filename
      const filename = path.basename(decodeURIComponent(req.params.filename));
      const filePath = path.join(UPLOAD_DIR, filename);

      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'File not found' });
      }

      fs.unlinkSync(filePath);
      res.status(204).end();
    } catch (error: any) {
      res.status(500).json({ error: 'Failed to delete file: ' + error.message });
    }
  });

  // Flag to prevent multiple WebSocketServer initializations
  let wsInitialized = false;

  // Create a function to initialize WebSocket server after the HTTP server is listening
  const initWebSocketServer = () => {
    // Skip initialization if WebSocket server is already initialized
    if (wsInitialized || wss !== null) {
      console.log('WebSocket server already initialized, skipping...');
      return;
    }

    try {
      // Create WebSocket server once the HTTP server is listening. Upgrades are
      // gated manually so unauthenticated clients cannot open notebook kernels.
      wss = new WebSocketServer({ noServer: true });
      wsInitialized = true;

      httpServer.on("upgrade", async (req, socket, head) => {
        if (req.url?.split("?")[0] !== "/ws") return;
        try {
          const authorized = localRequest(req, httpServer);
          if (!authorized) {
            rejectWebSocketUpgrade(socket);
            return;
          }

          wss?.handleUpgrade(req, socket, head, (ws) => {
            wss?.emit("connection", ws, req);
          });
        } catch (error) {
          console.error("[ws] WebSocket upgrade auth failed:", error);
          rejectWebSocketUpgrade(socket);
        }
      });

      // WebSocket connection handling
      wss.on('connection', (ws: WebSocket) => {
        console.log('Client connected to WebSocket');

        // Set up Jupyter bridge for this connection
        const cleanup = jupyterBridge.handleConnection(ws);

        ws.on('message', async (message) => {
          try {
            const data = JSON.parse(message.toString());
            if (data.type === 'ping') {
              ws.send(JSON.stringify({ type: 'pong' }));
            }
          } catch (error) {
            // Ignore invalid JSON messages (might be Jupyter messages)
          }
        });

        ws.on('close', () => {
          console.log('Client disconnected from WebSocket');
          cleanup();
        });
      });

      console.log('WebSocket server initialized successfully');
    } catch (err) {
      console.error('Failed to initialize WebSocket server:', err);
    }
  };

  // Add the initWebSocketServer function to the httpServer object for later use
  (httpServer as any).initWebSocketServer = initWebSocketServer;

  return httpServer;
}
