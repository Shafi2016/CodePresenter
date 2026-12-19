import { useState, useEffect, useCallback, useRef } from "react";
import { Notebook, Cell, CellType } from "@/types";
import { useJupyter } from "@/hooks/use-jupyter";
import { useToast } from "@/hooks/use-toast";
import { googleDriveService } from "@/lib/google-drive";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { v4 as uuidv4 } from "uuid";

// Using a discriminated union type for safer type handling
type UndoHistory =
  | { type: 'delete'; cells: Cell[]; index: number }
  | { type: 'cut'; cellId: string; content: string }
  | { type: 'clear'; cellId: string; cell: Cell };

const createEmptyNotebook = (): Notebook => ({
  id: uuidv4(),
  title: "Untitled.ipynb",
  cells: [
    {
      id: uuidv4(),
      type: "markdown",
      content: "",
      execution_state: "idle",
      outputs: [],
    },
    {
      id: uuidv4(),
      type: "code",
      content: "",
      execution_state: "idle",
      outputs: [],
    },
  ],
});

// Helper function to get valid Drive token
const getValidDriveToken = async () => {
  const exp = Number(localStorage.getItem("googleAccessTokenExpiresAt") || 0);
  let token = localStorage.getItem("googleAccessToken");

  if (!token || Date.now() >= exp - 60_000) {
    // Token expired or missing - need to re-authenticate
    throw new Error("Google access token expired. Please sign out and sign in again to refresh Drive permissions.");
  }

  if (!token) {
    throw new Error("Failed to obtain Google Drive access token.");
  }

  return token;
};

export function useNotebook(notebookId?: string, initialNotebook?: Notebook) {
  // Debug the incoming initialNotebook
  console.log('Initial notebook in useNotebook hook:', initialNotebook);

  // Ensure the initialNotebook data is properly structured
  // Check if it's a valid notebook object with a cells array
  let safeInitialNotebook;
  if (initialNotebook) {
    if (typeof initialNotebook === 'object' &&
        !Array.isArray(initialNotebook) &&
        'cells' in initialNotebook &&
        Array.isArray((initialNotebook as any).cells)) {
      // Valid notebook object
      safeInitialNotebook = initialNotebook;
    } else if (Array.isArray(initialNotebook)) {
      console.warn('Received array instead of notebook object:', initialNotebook);
      // If we received an array (like from /api/notebooks), don't use it
      safeInitialNotebook = createEmptyNotebook();
    } else {
      console.warn('Invalid notebook data structure:', initialNotebook);
      safeInitialNotebook = createEmptyNotebook();
    }
  } else {
    safeInitialNotebook = createEmptyNotebook();
  }

  const [notebook, setNotebook] = useState<Notebook>(safeInitialNotebook);
  const [activeCell, setActiveCell] = useState<string | null>(null);
  const [history, setHistory] = useState<UndoHistory[]>([]);
  const { toast } = useToast();
  const {
    connectToKernel,
    executeCode,
    interruptKernel,
    isConnected
  } = useJupyter();
  const queryClient = useQueryClient();

  // Fetch notebook if ID is provided
  const { data: fetchedNotebook, isLoading } = useQuery({
    queryKey: [`/api/notebooks/${notebookId}`],
    enabled: !!notebookId && !initialNotebook,
    staleTime: Infinity,
  });

  // Save notebook mutation
  const saveNotebookMutation = useMutation({
    mutationFn: async (notebookData: Notebook) => {
      const endpoint = notebookId
        ? `/api/notebooks/${notebookId}`
        : "/api/notebooks";

      const response = await apiRequest(
        notebookId ? "PUT" : "POST",
        endpoint,
        notebookData
      );

      return response.json();
    },
    onSuccess: async (data) => {
      toast({
        title: "Notebook saved",
        description: "Your notebook has been saved successfully.",
      });

      queryClient.invalidateQueries({ queryKey: ['/api/notebooks/recent'] });

      if (!notebookId && data.id) {
        // If this was a new notebook, update the URL
        window.history.replaceState(
          {},
          document.title,
          `/code/notebook/${data.id}`
        );
      }

      // Also save to Google Drive if connected
      if (localStorage.getItem('googleDriveConnected') === 'true') {
        console.log('🔍 Starting Google Drive save process...');
        try {
          // Get valid Drive token with expiration check
          const googleAccessToken = await getValidDriveToken();
          console.log('🔍 Valid Google access token obtained');

          const requestBody = {
            notebook: data, // Use the saved notebook data
            userEmail: localStorage.getItem('googleDriveUser') || 'unknown',
            accessToken: googleAccessToken
          };

          console.log('🔍 Making request to /api/google-drive/save-notebook');
          console.log('🔍 Request body:', {
            notebook: { title: data.title, cellCount: data.cells?.length },
            userEmail: requestBody.userEmail,
            hasAccessToken: !!requestBody.accessToken
          });

          // Save to Google Drive
          const response = await fetch('/api/google-drive/save-notebook', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(requestBody)
          });

          console.log('🔍 Response status:', response.status);
          console.log('🔍 Response ok:', response.ok);

          if (!response.ok) {
            const errorText = await response.text();
            console.error('🔍 Response error:', errorText);
            throw new Error(`Failed to save to Google Drive: ${response.status} ${response.statusText} - ${errorText}`);
          }

          const driveResult = await response.json();
          console.log('🔍 Drive result:', driveResult);

          if (driveResult.success && (driveResult.colabUrl || driveResult.webViewLink)) {
            const urlToOpen = driveResult.colabUrl || driveResult.webViewLink;
            const description = driveResult.colabUrl ? "Opening notebook in Colab..." : "Opening notebook in Google Drive...";

            console.log('✅ Google Drive save successful, opening:', urlToOpen);
            toast({
              title: "Saved to Google Drive",
              description: description,
            });

            // Open in Colab (preferred) or Drive as fallback
            window.open(urlToOpen, '_blank');
          } else {
            console.error('🔍 Drive result missing success or webViewLink:', driveResult);
            throw new Error('Google Drive save response was invalid');
          }

        } catch (error) {
          console.error('❌ Failed to save to Google Drive:', error);

          // Check if it's a token expiration error
          const errorMessage = error instanceof Error ? error.message : 'Unknown error';
          const isTokenError = errorMessage.includes('token expired') || errorMessage.includes('access token');

          toast({
            title: "Google Drive save failed",
            description: isTokenError
              ? "Google Drive token expired. Please sign out and sign in again to refresh permissions."
              : `Local save succeeded, but failed to save to Google Drive: ${errorMessage}`,
            variant: "destructive",
          });
        }
      } else {
        console.log('🔍 Google Drive not connected, skipping Drive save');
      }
    },
    onError: (error) => {
      toast({
        title: "Failed to save notebook",
        description: error.toString(),
        variant: "destructive",
      });
    },
  });

  // Initialize notebook from fetched data
  useEffect(() => {
    if (fetchedNotebook) {
      try {
        // Safely create a copy with proper type checking
        const notebookData = fetchedNotebook as any;
        // Check if we have a valid notebook object or just metadata
        if (typeof notebookData === 'object' && !Array.isArray(notebookData) && notebookData.cells) {
          const formattedNotebook: Notebook = {
            id: typeof notebookData.id === 'string' ? notebookData.id :
                 typeof notebookData.id === 'number' ? String(notebookData.id) : uuidv4(),
            title: typeof notebookData.title === 'string' ? notebookData.title : 'Untitled Notebook',
            cells: Array.isArray(notebookData.cells) ?
                notebookData.cells.map((cell: any) => ({
                  id: cell.id || uuidv4(),
                  type: cell.type || 'code',
                  content: cell.content || '',
                  execution_state: cell.execution_state || 'idle',
                  execution_count: cell.execution_count,
                  outputs: [] // Clear all outputs on load so they don't appear until executed
                })) : [],
            kernel: notebookData.kernel || undefined,
          };

          console.log('Formatted notebook from fetchedNotebook:', formattedNotebook);
          setNotebook(formattedNotebook);

          // Set the first cell as active if there are cells
          if (formattedNotebook.cells.length > 0) {
            setActiveCell(formattedNotebook.cells[0].id);
          }
        } else {
          console.error('Fetched data is not a valid notebook:', notebookData);
          toast({
            title: 'Error',
            description: 'Invalid notebook data received',
            variant: 'destructive'
          });
        }
      } catch (err) {
        console.error('Error processing notebook data:', err);
        toast({
          title: 'Error',
          description: 'Failed to process notebook data',
          variant: 'destructive'
        });
      }
    }
  }, [fetchedNotebook, toast]);

  // REMOVED: Kernel connection is now handled only in Notebook.tsx component
  // to prevent multiple connections. Do NOT add connectToKernel here.

  const updateCellContent = useCallback((id: string, content: string) => {
    setNotebook((prev) => ({
      ...prev,
      cells: prev.cells.map((cell) =>
        cell.id === id ? { ...cell, content } : cell
      ),
    }));
  }, []);

  const updateNotebookTitle = useCallback((title: string) => {
    setNotebook((prev) => ({
      ...prev,
      title,
    }));
  }, []);

  const addCell = useCallback((type: CellType = "code", afterId?: string | null, position?: number) => {
    const newCell: Cell = {
      id: uuidv4(),
      type,
      content: type === "code" ? "" : "## New markdown cell",
      execution_state: "idle",
      outputs: [],
    };

    setNotebook((prev) => {
      let newCells;

      // If position is specified, insert at that position
      if (typeof position === 'number') {
        newCells = [
          ...prev.cells.slice(0, position),
          newCell,
          ...prev.cells.slice(position)
        ];
      }
      // Otherwise, use the existing logic for afterId
      else if (afterId) {
        const index = prev.cells.findIndex((cell) => cell.id === afterId);
        if (index >= 0) {
          newCells = [
            ...prev.cells.slice(0, index + 1),
            newCell,
            ...prev.cells.slice(index + 1),
          ];
        } else {
          newCells = [...prev.cells, newCell];
        }
      } else if (activeCell) {
        const index = prev.cells.findIndex((cell) => cell.id === activeCell);
        if (index >= 0) {
          newCells = [
            ...prev.cells.slice(0, index + 1),
            newCell,
            ...prev.cells.slice(index + 1),
          ];
        } else {
          newCells = [...prev.cells, newCell];
        }
      } else {
        newCells = [...prev.cells, newCell];
      }

      return {
        ...prev,
        cells: newCells,
      };
    });

    setActiveCell(newCell.id);
    return newCell.id;
  }, [activeCell]);

  const executeCell = useCallback(
    async (id?: string) => {
      // If no ID is provided, execute the active cell
      const cellId = id || activeCell;

      if (!cellId) {
        toast({
          title: "No cell selected",
          description: "Please select a cell to execute.",
          variant: "destructive",
        });
        return;
      }

      const cell = notebook.cells.find((c) => c.id === cellId);

      if (!cell) {
        toast({
          title: "Cell not found",
          description: "The selected cell was not found.",
          variant: "destructive",
        });
        return;
      }

      if (cell.type !== "code") {
        toast({
          description: "Only code cells can be executed.",
        });
        return;
      }

      // Update cell state to running
      setNotebook((prev) => ({
        ...prev,
        cells: prev.cells.map((c) =>
          c.id === cellId ? { ...c, execution_state: "running" } : c
        ),
      }));

      try {
        const result = await executeCode(cell.content, cellId);

        // Update cell with execution results
        setNotebook((prev) => ({
          ...prev,
          cells: prev.cells.map((c) =>
            c.id === cellId
              ? {
                  ...c,
                  execution_state: result.status === "ok" ? "complete" : "error",
                  execution_count: result.execution_count,
                  outputs: result.outputs || [],
                }
              : c
          ),
        }));
      } catch (error: any) {
        console.error("Execution error:", error);

        // Format the error message
        const errorMessage = error?.toString() || 'Unknown execution error';

        // Update cell state to error
        setNotebook((prev) => ({
          ...prev,
          cells: prev.cells.map((c) =>
            c.id === cellId
              ? {
                  ...c,
                  execution_state: "error",
                  outputs: [
                    {
                      id: uuidv4(),
                      output_type: "error",
                      traceback: [errorMessage],
                    },
                  ],
                }
              : c
          ),
        }));

        toast({
          title: "Execution failed",
          description: errorMessage,
          variant: "destructive",
        });
      }
    },
    [activeCell, executeCode, notebook.cells, toast]
  );

  const saveNotebook = useCallback(() => {
    saveNotebookMutation.mutate(notebook);
  }, [notebook, saveNotebookMutation]);

  const moveCell = useCallback(
    (id: string, direction: "up" | "down") => {
      const index = notebook.cells.findIndex((cell) => cell.id === id);

      if (
        (direction === "up" && index === 0) ||
        (direction === "down" && index === notebook.cells.length - 1) ||
        index === -1
      ) {
        return;
      }

      const newIndex = direction === "up" ? index - 1 : index + 1;
      const newCells = [...notebook.cells];

      // Swap cells
      [newCells[index], newCells[newIndex]] = [
        newCells[newIndex],
        newCells[index],
      ];

      setNotebook((prev) => ({
        ...prev,
        cells: newCells,
      }));
    },
    [notebook]
  );

  const deleteCell = useCallback(
    (id: string) => {
      if (notebook.cells.length <= 1) {
        toast({
          description: "Cannot delete the last cell.",
        });
        return;
      }

      // Store current state for undo
      const cellToDelete = notebook.cells.find(cell => cell.id === id);
      const cellIndex = notebook.cells.findIndex(cell => cell.id === id);

      if (cellToDelete && cellIndex !== -1) {
        setHistory(prev => [
          ...prev,
          { type: 'delete', cells: [cellToDelete], index: cellIndex }
        ]);
      }

      setNotebook((prev) => {
        const newCells = prev.cells.filter((cell) => cell.id !== id);

        // If active cell is being deleted, select another cell
        if (activeCell === id) {
          const index = prev.cells.findIndex((cell) => cell.id === id);
          const newActiveIndex = Math.min(index, newCells.length - 1);

          if (newActiveIndex >= 0) {
            setActiveCell(newCells[newActiveIndex].id);
          } else {
            setActiveCell(null);
          }
        }

        return {
          ...prev,
          cells: newCells,
        };
      });
    },
    [activeCell, notebook.cells.length, notebook.cells, toast]
  );

  const copyCellContent = useCallback(
    (id: string) => {
      const cell = notebook.cells.find((c) => c.id === id);

      if (cell) {
        navigator.clipboard.writeText(cell.content).then(
          () => {
            toast({
              description: "Cell content copied to clipboard.",
            });
          },
          (err) => {
            console.error("Failed to copy:", err);
            toast({
              title: "Failed to copy",
              description: "Could not copy content to clipboard.",
              variant: "destructive",
            });
          }
        );
      }
    },
    [notebook.cells, toast]
  );

  const cutCellContent = useCallback(
    (id: string) => {
      const cell = notebook.cells.find((c) => c.id === id);

      if (cell) {
        // Store current state for undo
        setHistory(prev => [
          ...prev,
          { type: 'cut', cellId: id, content: cell.content }
        ]);

        navigator.clipboard.writeText(cell.content).then(
          () => {
            updateCellContent(id, "");
            toast({
              description: "Cell content cut to clipboard.",
            });
          },
          (err) => {
            console.error("Failed to cut:", err);
            toast({
              title: "Failed to cut",
              description: "Could not cut content to clipboard.",
              variant: "destructive",
            });
          }
        );
      }
    },
    [notebook.cells, toast, updateCellContent]
  );

  const clearCellOutputs = useCallback(
    (id: string) => {
      const cell = notebook.cells.find(c => c.id === id);

      if (cell && cell.outputs.length > 0) {
        // Store outputs for undo
        setHistory(prev => [
          ...prev,
          { type: 'clear', cellId: id, cell: { ...cell } }
        ]);
      }

      setNotebook((prev) => ({
        ...prev,
        cells: prev.cells.map((c) =>
          c.id === id ? { ...c, outputs: [] } : c
        ),
      }));
    },
    [notebook.cells]
  );

  // Reset a single cell's execution_state (without clearing outputs)
  const resetCellExecutionState = useCallback((id: string) => {
    setNotebook((prev) => ({
      ...prev,
      cells: prev.cells.map((c) =>
        c.id === id ? { ...c, execution_state: "idle", execution_count: undefined } : c
      ),
    }));
  }, []);

  // Reset execution state and clear outputs for all code cells after kernel restart
  const resetNotebookExecutionState = useCallback(() => {
    setNotebook((prev) => ({
      ...prev,
      cells: prev.cells.map((c) =>
        c.type === 'code'
          ? { ...c, execution_state: 'idle', execution_count: undefined, outputs: [] }
          : c
      ),
    }));
  }, []);

  // Undo the last action (delete, cut, clear outputs)
  const undo = useCallback(() => {
    if (history.length === 0) {
      toast({
        description: "Nothing to undo.",
      });
      return;
    }

    // Get the last action
    const lastAction = history[history.length - 1];

    // Remove it from history
    setHistory(prev => prev.slice(0, -1));

    switch (lastAction.type) {
      case 'delete':
        if (lastAction.cells && Array.isArray(lastAction.cells) && lastAction.cells.length > 0 && typeof lastAction.index === 'number') {
          setNotebook(prev => {
            // Create new cells array with the deleted cell restored at its original position
            const newCells = [...prev.cells];
            newCells.splice(lastAction.index, 0, ...lastAction.cells);

            return {
              ...prev,
              cells: newCells
            };
          });

          toast({
            description: "Restored deleted cell.",
          });
        }
        break;

      case 'cut':
        if (lastAction.cellId && lastAction.content) {
          updateCellContent(lastAction.cellId, lastAction.content);

          toast({
            description: "Restored cut content.",
          });
        }
        break;

      case 'clear':
        if (lastAction.cellId && lastAction.cell) {
          const originalCell = lastAction.cell;

          setNotebook(prev => ({
            ...prev,
            cells: prev.cells.map(c =>
              c.id === lastAction.cellId ? { ...c, outputs: originalCell.outputs } : c
            )
          }));

          toast({
            description: "Restored cell outputs.",
          });
        }
        break;
    }
  }, [history, toast, updateCellContent]);

  return {
    notebook,
    activeCell,
    setActiveCell,
    updateCellContent,
    addCell,
    executeCell,
    saveNotebook,
    updateNotebookTitle,
    moveCell,
    deleteCell,
    copyCellContent,
    cutCellContent,
    clearCellOutputs,
    resetCellExecutionState,
    resetNotebookExecutionState,
    undo, // Add undo function to the returned object
    isLoading,
  };
}
