import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { generatePublicId } from '../../common/utils/public-id';

export type NewsDocument = News & Document;

@Schema({ timestamps: true })
export class News {
  @Prop({
    required: true,
    unique: true,
    index: true,
    default: () => generatePublicId('NEWS'),
  })
  publicId!: string;

  @Prop({ required: true, trim: true })
  title!: string;

  @Prop({ required: false, trim: true, default: '' })
  redirectUrl?: string;

  @Prop({ required: false, trim: true, default: '' })
  attachmentUrl?: string;

  @Prop({
    type: String,
    enum: ['Active', 'Inactive', 'active', 'inactive'],
    default: 'Inactive',
    set: (v: string) => {
      if (!v) return 'Inactive';
      const clean = v.trim().toLowerCase();
      return clean === 'active' ? 'Active' : 'Inactive';
    },
    index: true,
  })
  status!: string;

  @Prop({ default: Date.now })
  createdAt!: Date;
}

export const NewsSchema = SchemaFactory.createForClass(News);
