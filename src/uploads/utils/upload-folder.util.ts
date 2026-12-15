import { ConfigService } from '@nestjs/config';
import { MulterFile } from '../../common/interfaces/multer.interface';
import { getCloudinaryRootFolder } from './media-helper';

export type UploadExtensionDirectory =
  | 'images'
  | 'pdfs'
  | 'videos'
  | 'audios'
  | 'documents'
  | 'others';

export const UPLOAD_EXTENSION_DIRECTORIES: readonly UploadExtensionDirectory[] = [
  'images',
  'pdfs',
  'videos',
  'audios',
  'documents',
  'others',
] as const;

const PDF_EXTENSIONS = new Set(['pdf']);
const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'svg',
  'bmp',
  'ico',
  'avif',
  'tiff',
  'tif',
  'heic',
  'heif',
  'jfif',
  'pjpeg',
  'pjp',
]);
const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'webm',
  'mov',
  'avi',
  'mkv',
  'm4v',
  'wmv',
  'flv',
  '3gp',
  'ogv',
  'mpeg',
  'mpg',
]);
const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'aac',
  'flac',
  'wma',
  'opus',
]);
const DOCUMENT_EXTENSIONS = new Set([
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'txt',
  'csv',
  'rtf',
  'odt',
  'ods',
  'odp',
  'pages',
  'numbers',
  'key',
]);

/**
 * Extracts a lowercase file extension (without leading dot) from a filename or URL.
 */
export function getFileExtension(filenameOrUrl?: string | null): string {
  if (!filenameOrUrl || typeof filenameOrUrl !== 'string') return '';
  const clean = filenameOrUrl.trim().split(/[?#]/)[0];
  const lastSegment = clean.split('/').pop() || clean;
  const dotIdx = lastSegment.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === lastSegment.length - 1) return '';
  return lastSegment.slice(dotIdx + 1).toLowerCase();
}

/**
 * Resolves the flat extension-based directory name ('images', 'pdfs', 'videos', 'audios', 'documents', 'others')
 * from either an uploaded Multer file or a file URL/path + optional MIME type.
 */
export function getUploadExtensionDirectory(
  fileOrPath?: Pick<MulterFile, 'mimetype' | 'originalname'> | string | null,
  mimeTypeHint?: string,
): UploadExtensionDirectory {
  const filename =
    typeof fileOrPath === 'string'
      ? fileOrPath
      : fileOrPath?.originalname || '';
  const mime = (
    (typeof fileOrPath === 'object' && fileOrPath ? fileOrPath.mimetype : mimeTypeHint) ||
    ''
  )
    .toLowerCase()
    .trim();

  const ext = getFileExtension(filename);

  if (PDF_EXTENSIONS.has(ext) || mime === 'application/pdf' || mime.includes('/pdf')) {
    return 'pdfs';
  }
  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) {
    return 'images';
  }
  if (VIDEO_EXTENSIONS.has(ext) || mime.startsWith('video/')) {
    return 'videos';
  }
  if (AUDIO_EXTENSIONS.has(ext) || mime.startsWith('audio/')) {
    return 'audios';
  }
  if (
    DOCUMENT_EXTENSIONS.has(ext) ||
    mime.includes('msword') ||
    mime.includes('officedocument') ||
    mime.includes('vnd.ms-') ||
    mime.includes('opendocument') ||
    mime === 'text/csv' ||
    mime === 'text/plain' ||
    mime === 'application/rtf'
  ) {
    return 'documents';
  }

  return 'others';
}

/**
 * Returns the base Cloudinary assets prefix (e.g. "school-app/assets" or "ips-education/assets").
 */
export function getCloudinaryAssetsPrefix(configService?: ConfigService): string {
  const rootFolder = getCloudinaryRootFolder(configService);
  if (!rootFolder) return 'assets';
  const cleanRoot = rootFolder.replace(/\/+$/, '');
  return cleanRoot.toLowerCase().endsWith('/assets')
    ? cleanRoot
    : `${cleanRoot}/assets`;
}

/**
 * Resolves the full Cloudinary folder path strictly from file extension/MIME type.
 * Example: "school-app/assets/images", "school-app/assets/pdfs", "school-app/assets/videos".
 */
export function resolveCloudinaryExtensionFolder(
  file: Pick<MulterFile, 'mimetype' | 'originalname'>,
  configService?: ConfigService,
): { directory: UploadExtensionDirectory; folder: string } {
  const directory = getUploadExtensionDirectory(file);
  const assetsPrefix = getCloudinaryAssetsPrefix(configService);
  return {
    directory,
    folder: `${assetsPrefix}/${directory}`,
  };
}
