import { BadRequestException } from '@nestjs/common';
import { MulterFile } from '../../common/interfaces/multer.interface';
import {
  MAX_IMAGE_SIZE_BYTES,
  MAX_PROFILE_IMAGE_SIZE_BYTES,
  MAX_VIDEO_SIZE_BYTES,
  getImageMaxSizeLimit,
  isImageFile,
  isStudentOrStaffImageTarget,
  isVideoFile,
  validateImageFileSize,
  validateUploadFileSize,
  validateVideoFileSize,
} from './upload-size.util';

function createMockFile(
  sizeBytes: number,
  mimetype = 'image/jpeg',
  originalname = 'photo.jpg',
  allocateBuffer = true,
): MulterFile {
  return {
    fieldname: 'file',
    originalname,
    encoding: '7bit',
    mimetype,
    size: sizeBytes,
    buffer: allocateBuffer ? Buffer.alloc(sizeBytes) : ({ length: sizeBytes } as Buffer),
    destination: '',
    filename: '',
    path: '',
    stream: null as any,
  };
}

describe('upload-size.util', () => {
  describe('isImageFile', () => {
    it('detects standard image mimetypes', () => {
      expect(isImageFile(createMockFile(100, 'image/jpeg', 'a.jpg'))).toBe(true);
      expect(isImageFile(createMockFile(100, 'image/png', 'a.png'))).toBe(true);
      expect(isImageFile(createMockFile(100, 'image/webp', 'a.webp'))).toBe(true);
      expect(isImageFile(createMockFile(100, 'image/svg+xml', 'a.svg'))).toBe(true);
    });

    it('detects image extension when mimetype is octet-stream', () => {
      expect(
        isImageFile(createMockFile(100, 'application/octet-stream', 'avatar.png')),
      ).toBe(true);
    });

    it('returns false for PDFs, videos, and documents', () => {
      expect(isImageFile(createMockFile(100, 'application/pdf', 'doc.pdf'))).toBe(false);
      expect(isImageFile(createMockFile(100, 'video/mp4', 'clip.mp4'))).toBe(false);
      expect(
        isImageFile(
          createMockFile(
            100,
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'resume.docx',
          ),
        ),
      ).toBe(false);
    });
  });

  describe('isStudentOrStaffImageTarget', () => {
    it('matches Student and Staff paths/folders', () => {
      expect(isStudentOrStaffImageTarget('Student')).toBe(true);
      expect(isStudentOrStaffImageTarget('Staff')).toBe(true);
      expect(isStudentOrStaffImageTarget('ips-education/assets/Student')).toBe(true);
      expect(isStudentOrStaffImageTarget('ips-education/assets/Staff')).toBe(true);
      expect(isStudentOrStaffImageTarget('/Student/avatar.jpg')).toBe(true);
      expect(isStudentOrStaffImageTarget('https://res.cloudinary.com/demo/image/upload/ips-education/assets/Staff/a.png')).toBe(true);
    });

    it('does not match Documents/Staff or general folders', () => {
      expect(isStudentOrStaffImageTarget('ips-education/assets/Documents/Staff')).toBe(false);
      expect(isStudentOrStaffImageTarget('ips-education/assets/Documents/Student')).toBe(false);
      expect(isStudentOrStaffImageTarget('ips-education/assets/Album/Events')).toBe(false);
      expect(isStudentOrStaffImageTarget('ips-education/assets/Album/StudentLife')).toBe(false);
      expect(isStudentOrStaffImageTarget('ips-education/assets/Settings/Logos')).toBe(false);
      expect(isStudentOrStaffImageTarget(undefined)).toBe(false);
    });
  });

  describe('getImageMaxSizeLimit', () => {
    it('returns 500 KB for Student/Staff and 5 MB otherwise', () => {
      expect(getImageMaxSizeLimit('ips-education/assets/Student')).toEqual({
        maxBytes: MAX_PROFILE_IMAGE_SIZE_BYTES,
        maxLabel: '500 KB',
        isProfileAvatar: true,
      });
      expect(getImageMaxSizeLimit('ips-education/assets/Album/Events')).toEqual({
        maxBytes: MAX_IMAGE_SIZE_BYTES,
        maxLabel: '5 MB',
        isProfileAvatar: false,
      });
    });
  });

  describe('validateImageFileSize', () => {
    it('allows Student and Staff images up to 500 KB', () => {
      const exact500Kb = createMockFile(MAX_PROFILE_IMAGE_SIZE_BYTES, 'image/jpeg', 'avatar.jpg');
      expect(() => validateImageFileSize(exact500Kb, 'ips-education/assets/Student')).not.toThrow();
      expect(() => validateImageFileSize(exact500Kb, 'ips-education/assets/Staff')).not.toThrow();
    });

    it('rejects Student and Staff images over 500 KB', () => {
      const over500Kb = createMockFile(MAX_PROFILE_IMAGE_SIZE_BYTES + 1, 'image/png', 'avatar.png');
      expect(() => validateImageFileSize(over500Kb, 'ips-education/assets/Student')).toThrow(
        BadRequestException,
      );
      expect(() => validateImageFileSize(over500Kb, 'ips-education/assets/Staff')).toThrow(
        /500 KB/,
      );
    });

    it('allows general images up to 5 MB', () => {
      const twoMb = createMockFile(2 * 1024 * 1024, 'image/jpeg', 'banner.jpg');
      const exactFiveMb = createMockFile(MAX_IMAGE_SIZE_BYTES, 'image/webp', 'hero.webp');
      expect(() => validateImageFileSize(twoMb, 'ips-education/assets/Album/Events')).not.toThrow();
      expect(() => validateImageFileSize(exactFiveMb, 'ips-education/assets/Others')).not.toThrow();
    });

    it('rejects general images over 5 MB', () => {
      const over5Mb = createMockFile(MAX_IMAGE_SIZE_BYTES + 1, 'image/jpeg', 'huge.jpg');
      expect(() => validateImageFileSize(over5Mb, 'ips-education/assets/Album/Events')).toThrow(
        BadRequestException,
      );
      expect(() => validateImageFileSize(over5Mb, 'ips-education/assets/Others')).toThrow(
        /5 MB/,
      );
    });

    it('skips size check for PDFs, videos, and non-image documents even in Student/Staff', () => {
      const twoMbPdf = createMockFile(2 * 1024 * 1024, 'application/pdf', 'marksheet.pdf');
      const eightMbVideo = createMockFile(8 * 1024 * 1024, 'video/mp4', 'campus.mp4');
      expect(() => validateImageFileSize(twoMbPdf, 'ips-education/assets/Student')).not.toThrow();
      expect(() => validateImageFileSize(eightMbVideo, 'ips-education/assets/Videos')).not.toThrow();
    });
  });

  describe('isVideoFile & validateVideoFileSize / validateUploadFileSize', () => {
    it('detects video mimetypes and extensions', () => {
      expect(isVideoFile(createMockFile(100, 'video/mp4', 'clip.mp4'))).toBe(true);
      expect(isVideoFile(createMockFile(100, 'video/webm', 'clip.webm'))).toBe(true);
      expect(isVideoFile(createMockFile(100, 'application/octet-stream', 'clip.mov'))).toBe(true);
      expect(isVideoFile(createMockFile(100, 'image/jpeg', 'photo.jpg'))).toBe(false);
      expect(isVideoFile(createMockFile(100, 'application/pdf', 'doc.pdf'))).toBe(false);
    });

    it('allows videos up to 50 MB', () => {
      const exact50Mb = createMockFile(MAX_VIDEO_SIZE_BYTES, 'video/mp4', 'tour.mp4', false);
      expect(() => validateVideoFileSize(exact50Mb)).not.toThrow();
      expect(() => validateUploadFileSize(exact50Mb, 'ips-education/assets/Videos')).not.toThrow();
    });

    it('rejects videos over 50 MB', () => {
      const over50Mb = createMockFile(MAX_VIDEO_SIZE_BYTES + 1, 'video/mp4', 'huge.mp4', false);
      expect(() => validateVideoFileSize(over50Mb)).toThrow(BadRequestException);
      expect(() => validateUploadFileSize(over50Mb, 'ips-education/assets/Videos')).toThrow(/50 MB/);
    });
  });
});
