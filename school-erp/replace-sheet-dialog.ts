import fs from 'fs';
import path from 'path';

const getFiles = (dir: string): string[] => {
  let results: string[] = [];
  const list = fs.readdirSync(dir);
  list.forEach(file => {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat && stat.isDirectory()) { 
      results = results.concat(getFiles(fullPath));
    } else { 
      if (fullPath.endsWith('client-page.tsx')) results.push(fullPath);
    }
  });
  return results;
};

const filesToFix = getFiles('d:/school-erp/src/app/(dashboard)/inventory');

for (const file of filesToFix) {
  let content = fs.readFileSync(file, 'utf8');
  if (content.includes('@/components/ui/sheet')) {
    // 1. replace imports
    content = content.replace(/import \{.*?\} from '@\/components\/ui\/sheet';/s, "import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogClose, DialogFooter } from '@/components/ui/dialog';");
    
    // 2. replace tags
    content = content.replace(/<Sheet>/g, '<Dialog>');
    content = content.replace(/<\/Sheet>/g, '</Dialog>');
    content = content.replace(/<SheetTrigger/g, '<DialogTrigger');
    content = content.replace(/<\/SheetTrigger>/g, '</DialogTrigger>');
    content = content.replace(/<SheetContent[^>]*>/g, '<DialogContent className="sm:max-w-[540px]">');
    content = content.replace(/<\/SheetContent>/g, '</DialogContent>');
    content = content.replace(/<SheetHeader[^>]*>/g, '<DialogHeader className="flex flex-row items-center justify-between">');
    content = content.replace(/<\/SheetHeader>/g, '</DialogHeader>');
    content = content.replace(/<SheetTitle/g, '<DialogTitle');
    content = content.replace(/<\/SheetTitle>/g, '</DialogTitle>');
    content = content.replace(/<SheetFooter[^>]*>/g, '<DialogFooter className="mt-6">');
    content = content.replace(/<\/SheetFooter>/g, '</DialogFooter>');
    content = content.replace(/<SheetClose/g, '<DialogClose');
    content = content.replace(/<\/SheetClose>/g, '</DialogClose>');
    
    // 3. remove div classes that were specific to sheet
    content = content.replace(/<div className="flex-1 overflow-y-auto p-6 space-y-8">/g, '<div className="py-4 space-y-6">');

    fs.writeFileSync(file, content, 'utf8');
    console.log('Fixed', file);
  }
}
