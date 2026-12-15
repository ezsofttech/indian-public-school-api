import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type PublicDisclosureConfigDocument = PublicDisclosureConfig & Document;

@Schema({ timestamps: true })
export class PublicDisclosureConfig {
  @Prop({ default: '' })
  affiliationNo!: string;

  @Prop({ default: '' })
  schoolCode!: string;

  @Prop({ default: false })
  showNotice!: boolean;

  @Prop({ default: '' })
  complianceNote!: string;
}

export const PublicDisclosureConfigSchema =
  SchemaFactory.createForClass(PublicDisclosureConfig);
