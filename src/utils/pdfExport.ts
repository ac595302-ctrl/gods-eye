import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { captureViewportImages } from '../components/media/ViewportImage';
import { poppedOutDocuments } from '../platform/windows/popOut';

// Helper to convert any CSS color to rgba using Canvas API
const convertColorToRgba = (color: string): string | null => {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgba(${r}, ${g}, ${b}, ${a / 255})`;
  } catch (e) {
    return null;
  }
};

// One export at a time: each changes inline styles and restores them after an await, so a second one that started
// meanwhile would keep the changed values as the originals. A repeat press gets the run that is already working.
const running = new Map<string, Promise<void>>();
let previous: Promise<unknown> = Promise.resolve();
export const exportToPDF = (elementId: string, filename: string = 'export.pdf'): Promise<void> => {
  let run = running.get(elementId);
  if (!run) {
    run = previous.then(() => writePdf(elementId, filename)).finally(() => running.delete(elementId));
    running.set(elementId, run);
    previous = run.catch(() => undefined);
  }
  return run;
};

const writePdf = async (elementId: string, filename: string) => {
  // The feature can be drawn in its own OS window: look there too.
  const element = document.getElementById(elementId) ?? poppedOutDocuments().map(doc => doc.getElementById(elementId)).find(Boolean) ?? null;
  if (!element) {
    const message = `PDF export failed: element #${elementId} was not found in the document.`;
    console.error(message);
    throw new Error(message);
  }

  // Store original styles to restore them later
  const originalStyles = new Map<HTMLElement, { prop: string, val: string }[]>();
  const parentStyles = new Map<HTMLElement, { overflow: string, height: string }>();

  try {
    // Temporarily fix scrollable parents for html2canvas
    let parent = element.parentElement;
    const view = element.ownerDocument.defaultView || window;
    while (parent && parent !== element.ownerDocument.body) {
      const style = view.getComputedStyle(parent);
      if (style.overflow === 'auto' || style.overflow === 'scroll' || style.overflowY === 'auto' || style.overflowY === 'scroll') {
        parentStyles.set(parent, { overflow: parent.style.overflow, height: parent.style.height });
        parent.style.setProperty('overflow', 'visible', 'important');
        parent.style.setProperty('height', 'auto', 'important');
      }
      parent = parent.parentElement;
    }

    // Pre-process the DOM to convert modern CSS colors to rgba for html2canvas
    const elements = element.getElementsByTagName('*');
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i] as HTMLElement;
      const style = view.getComputedStyle(el);
      const savedStyles: { prop: string, val: string }[] = [];
      
      ['backgroundColor', 'color', 'borderColor', 'outlineColor', 'textDecorationColor', 'boxShadow'].forEach(prop => {
        const cssProp = prop.replace(/([A-Z])/g, "-$1").toLowerCase();
        const val = style.getPropertyValue(cssProp);
        
        if (val && (val.includes('oklch') || val.includes('oklab') || val.includes('color-mix'))) {
          // Save original inline style
          savedStyles.push({ prop: cssProp, val: el.style.getPropertyValue(cssProp) });
          
          if (prop === 'boxShadow') {
            // Box shadow is complex to parse and convert, just remove it for PDF
            el.style.setProperty(cssProp, 'none', 'important');
          } else {
            // Convert color to rgba
            const rgbaColor = convertColorToRgba(val);
            if (rgbaColor) {
              el.style.setProperty(cssProp, rgbaColor, 'important');
            }
          }
        }
      });
      
      if (savedStyles.length > 0) {
        originalStyles.set(el, savedStyles);
      }
    }

    // Get the background color of the main element to use as canvas background
    let mainBgColor = view.getComputedStyle(element).backgroundColor;
    if (mainBgColor.includes('oklch') || mainBgColor.includes('oklab') || mainBgColor.includes('color-mix')) {
      mainBgColor = convertColorToRgba(mainBgColor) || '#0B0E14';
    }
    if (mainBgColor === 'rgba(0, 0, 0, 0)' || mainBgColor === 'transparent') {
      mainBgColor = '#0B0E14'; // Fallback to app background if transparent
    }

    const viewportWidth = typeof window !== 'undefined' ? view.innerWidth : 1920;
    const exportScale = Math.min(2, Math.max(1, 1920 / Math.max(viewportWidth, 640)));

    const canvas = await captureViewportImages(element, () => html2canvas(element, {
      scale: exportScale,
      useCORS: true,
      logging: false,
      backgroundColor: mainBgColor,
    }));

    const imgData = canvas.toDataURL('image/jpeg', 1.0);
    
    // A4 dimensions in mm
    const pdfWidth = 210;
    const pdfHeight = 297;
    
    const canvasWidth = canvas.width;
    const canvasHeight = canvas.height;
    
    // Calculate ratio to fit width
    const ratio = pdfWidth / canvasWidth;
    const imgHeight = canvasHeight * ratio;
    
    const pdf = new jsPDF('p', 'mm', 'a4');
    
    // Helper to fill PDF background
    const fillPdfBackground = () => {
      if (!mainBgColor || mainBgColor === 'rgba(0, 0, 0, 0)' || mainBgColor === 'transparent') return;
      
      let r = 255, g = 255, b = 255;
      
      if (mainBgColor.startsWith('#')) {
        const hex = mainBgColor.replace('#', '');
        if (hex.length === 3) {
          r = parseInt(hex.charAt(0) + hex.charAt(0), 16);
          g = parseInt(hex.charAt(1) + hex.charAt(1), 16);
          b = parseInt(hex.charAt(2) + hex.charAt(2), 16);
        } else if (hex.length >= 6) {
          r = parseInt(hex.substring(0, 2), 16);
          g = parseInt(hex.substring(2, 4), 16);
          b = parseInt(hex.substring(4, 6), 16);
        }
      } else {
        const rgbMatch = mainBgColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        if (rgbMatch) {
          r = parseInt(rgbMatch[1]);
          g = parseInt(rgbMatch[2]);
          b = parseInt(rgbMatch[3]);
        }
      }
      
      pdf.setFillColor(r, g, b);
      pdf.rect(0, 0, pdfWidth, pdfHeight, 'F');
    };
    
    // Set background color for first page
    fillPdfBackground();
    
    let heightLeft = imgHeight;
    let position = 0;
    
    // Add first page
    pdf.addImage(imgData, 'JPEG', 0, position, pdfWidth, imgHeight);
    heightLeft -= pdfHeight;
    
    // Add subsequent pages if needed
    while (heightLeft > 0) {
      position = heightLeft - imgHeight;
      pdf.addPage();
      
      // Fill background for new page
      fillPdfBackground();
      
      pdf.addImage(imgData, 'JPEG', 0, position, pdfWidth, imgHeight);
      heightLeft -= pdfHeight;
    }
    
    pdf.save(filename);
  } catch (error) {
    console.error('Error generating PDF:', error);
    throw error;
  } finally {
    // Restore parent styles
    parentStyles.forEach((styles, el) => {
      if (styles.overflow) el.style.setProperty('overflow', styles.overflow);
      else el.style.removeProperty('overflow');
      
      if (styles.height) el.style.setProperty('height', styles.height);
      else el.style.removeProperty('height');
    });

    // Restore original styles
    originalStyles.forEach((styles, el) => {
      styles.forEach(({ prop, val }) => {
        if (val) {
          el.style.setProperty(prop, val);
        } else {
          el.style.removeProperty(prop);
        }
      });
    });
  }
};
