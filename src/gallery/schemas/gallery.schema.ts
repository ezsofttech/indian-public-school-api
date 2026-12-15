import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { generatePublicId } from '../../common/utils/public-id';
import { GalleryEventType } from '../enums/gallery-event-type.enum';

export { GalleryEventType };

export type GalleryDocument = Gallery & Document;

@Schema({ timestamps: true })
export class Gallery {
  @Prop({
    required: false,
    unique: true,
    index: true,
    default: () => generatePublicId('GAL'),
  })
  publicId?: string;

  @Prop({ required: true, trim: true, index: true })
  eventName!: string;

  @Prop({ trim: true, default: GalleryEventType.EVENTS, index: true })
  eventType?: string;

  @Prop({ type: [String], required: false, default: [] })
  fileUrl?: string[];

  @Prop({ default: true, index: true })
  isPublished?: boolean;
}

export const GallerySchema = SchemaFactory.createForClass(Gallery);
