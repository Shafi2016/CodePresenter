import { Switch, Route } from "wouter";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/hooks/use-theme";
import { AuthProvider } from "@/contexts/AuthContext";
import NotFound from "@/pages/not-found";
import Home from "@/pages/home";
import NotebookPage from "@/pages/notebook-page";
import Files from "@/pages/Files";
import OpenPage from "@/pages/OpenPage";
import RenderModePage from "@/pages/RenderModePage";
export default function App() {
  return <ThemeProvider><AuthProvider><TooltipProvider>
    <Toaster />
    <Switch>
      <Route path="/" component={NotebookPage} />
      <Route path="/render-mode" component={RenderModePage} />
      <Route path="/code" component={NotebookPage} />
      <Route path="/code/notebooks" component={Home} />
      <Route path="/code/notebook/:id" component={NotebookPage} />
      <Route path="/code/open" component={OpenPage} />
      <Route path="/code/files" component={Files} />

      <Route path="/codepresenter" component={NotebookPage} />
      <Route path="/codepresenter/notebooks" component={Home} />
      <Route path="/codepresenter/notebook/:id" component={NotebookPage} />
      <Route path="/codepresenter/open" component={OpenPage} />
      <Route path="/codepresenter/files" component={Files} />

      <Route path="/notebooks" component={Home} />
      <Route path="/notebook/:id" component={NotebookPage} />
      <Route path="/notebook" component={NotebookPage} />
      <Route path="/open" component={OpenPage} />
      <Route path="/files" component={Files} />

      <Route component={NotFound} />
    </Switch>
  </TooltipProvider></AuthProvider></ThemeProvider>;
}
