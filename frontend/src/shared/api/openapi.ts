export interface components {
    schemas: {
        OrganizationRole: "owner" | "departure_editor";
        MyOrganizationList: {
            items: {
                id: components["schemas"]["Uuid"];
                name: string;
                role: components["schemas"]["OrganizationRole"];
            }[];
        };
        CreateOrganizationRequest: {
            name: string;
            owner_user_id: components["schemas"]["Uuid"];
        };
        CreatedOrganization: {
            id: components["schemas"]["Uuid"];
            name: string;
            owner_user_id: components["schemas"]["Uuid"];
        };
        OrganizationMember: {
            user_id: components["schemas"]["Uuid"];
            role: components["schemas"]["OrganizationRole"];
            enabled: boolean;
        };
        OrganizationMemberList: {
            items: components["schemas"]["OrganizationMember"][];
        };
        OrganizationTemplateDayInput: {
            description?: components["schemas"]["TripText"];
        };
        CreateOrganizationTemplateRequest: {
            title: components["schemas"]["TripTitle"];
            description?: components["schemas"]["TripText"];
            days: components["schemas"]["OrganizationTemplateDayInput"][];
        };
        UpdateOrganizationTemplateRequest: {
            template_revision_id: components["schemas"]["Uuid"];
            title: components["schemas"]["TripTitle"];
            description?: components["schemas"]["TripText"];
            days: components["schemas"]["OrganizationTemplateDayInput"][];
        };
        OrganizationTemplate: {
            id: components["schemas"]["Uuid"];
            organization_id: components["schemas"]["Uuid"];
            template_revision_id: components["schemas"]["Uuid"];
            title: components["schemas"]["TripTitle"];
            description: components["schemas"]["TripText"];
            days: {
                position: number;
                description: components["schemas"]["TripText"];
            }[];
        };
        OrganizationTemplateList: {
            items: components["schemas"]["OrganizationTemplate"][];
        };
        OrganizationDepartureCurrency: "RUB" | "EUR" | "USD";
        CreateOrganizationDepartureRequest: {
            template_revision_id: components["schemas"]["Uuid"];
            start_date: string;
            end_date?: string;
            capacity: number;
            price_minor: number;
            currency: components["schemas"]["OrganizationDepartureCurrency"];
            sales_start_date?: components["schemas"]["TripCalendarDate"];
            sales_end_date?: components["schemas"]["TripCalendarDate"];
        };
        UpdateOrganizationDeparturePrice: {
            trip_revision_id: components["schemas"]["Uuid"];
            price_minor: number;
            currency: components["schemas"]["OrganizationDepartureCurrency"];
        };
        OrganizationDeparture: {
            id: components["schemas"]["Uuid"];
            organization_id: components["schemas"]["Uuid"];
            template_id: components["schemas"]["Uuid"];
            template_revision_id: components["schemas"]["Uuid"];
            trip_revision_id: components["schemas"]["Uuid"];
            start_date: string;
            end_date: string;
            capacity: number;
            price_minor: number;
            currency: components["schemas"]["OrganizationDepartureCurrency"];
            sales_start_date: components["schemas"]["TripCalendarDate"];
            sales_end_date: components["schemas"]["TripCalendarDate"];
            status: "draft" | "published";
            occupied_slots: number;
            price_editable: boolean;
            lifecycle?: "planned" | "in_progress" | "completed" | "cancelled";
            active_publication_id?: components["schemas"]["Uuid"] | null;
            pending_applications?: number;
            available_actions?: ("cancel" | "reschedule")[];
            active_publication?: {
                start_date: string;
                end_date: string;
                capacity: number;
            } | null;
        };
        OrganizationDepartureList: {
            items: components["schemas"]["OrganizationDeparture"][];
        };
        DepartureCancellationRequest: {
            action: "cancel";
            explanation?: string;
        };
        DepartureRescheduleRequest: {
            action: "reschedule";
            new_start_date: string;
            explanation?: string;
        };
        DepartureChangeConfirmation: {
            preview_token: components["schemas"]["Uuid"];
        };
        DepartureCancellationPreview: {
            action: "cancel";
            departure_id: components["schemas"]["Uuid"];
            start_date: string;
            end_date: string;
            closes_enrollment: true;
            recipients: {
                confirmed: number;
                pending: number;
            };
            notification_text: string;
            preview_token: components["schemas"]["Uuid"];
        };
        DepartureCancellationResult: {
            action: "cancel";
            departure_id: components["schemas"]["Uuid"];
            lifecycle: "cancelled";
            start_date: string;
            end_date: string;
            enrollment_closed: true;
            notifications_queued: number;
        };
        DepartureReschedulePreview: {
            action: "reschedule";
            departure_id: components["schemas"]["Uuid"];
            start_date: string;
            end_date: string;
            new_start_date: string;
            new_end_date: string;
            closes_enrollment: false;
            recipients: {
                confirmed: number;
                pending: number;
            };
            notification_text: string;
            preview_token: components["schemas"]["Uuid"];
        };
        DepartureReschedulePending: {
            action: "reschedule";
            operation_id: components["schemas"]["Uuid"];
            status: "pending";
        };
        DepartureRescheduleSucceeded: {
            action: "reschedule";
            operation_id: components["schemas"]["Uuid"];
            status: "succeeded";
            departure_id: components["schemas"]["Uuid"];
            lifecycle: "planned";
            start_date: string;
            end_date: string;
            publication_id: components["schemas"]["Uuid"];
            trip_revision_id: components["schemas"]["Uuid"];
            notifications_queued: number;
        };
        DepartureRescheduleFailed: {
            action: "reschedule";
            operation_id: components["schemas"]["Uuid"];
            status: "failed";
            code: "INVALID_PUBLICATION_MANIFEST" | "INVALID_TRIP_DATES" | "NOT_FOUND" | "POI_PUBLICATION_RESTRICTED" | "PUBLICATION_CANCELLED" | "PUBLICATION_PRECONDITION_FAILED" | "PUBLICATION_TIMED_OUT" | "ROUTE_NOT_READY" | "ROUTE_REVISION_CONFLICT" | "SESSION_REQUIRED" | "TRIP_DEPARTURE_DATES_CONFLICT" | "TRIP_REVISION_CONFLICT";
        };
        DepartureSeriesSelection: {
            interval_days: 7 | 14;
            count: number;
            excluded_offsets: number[];
        };
        DepartureSeriesConfirmation: {
            interval_days: 7 | 14;
            count: number;
            excluded_offsets: number[];
            preview_token: string;
        };
        DepartureSeriesPreview: {
            preview_token: string;
            items: components["schemas"]["DepartureSeriesPreviewDate"][];
        };
        DepartureSeriesPreviewDate: {
            offset_days: number;
            start_date: string;
            end_date: string;
            sales_start_date: components["schemas"]["TripCalendarDate"];
            sales_end_date: components["schemas"]["TripCalendarDate"];
            status: "available" | "skipped";
        };
        DepartureSeriesResult: {
            items: components["schemas"]["DepartureSeriesResultDate"][];
        };
        DepartureSeriesResultDate: {
            offset_days: number;
            start_date: string;
            end_date: string;
            sales_start_date: components["schemas"]["TripCalendarDate"];
            sales_end_date: components["schemas"]["TripCalendarDate"];
            status: "created" | "skipped" | "pending";
            departure?: components["schemas"]["OrganizationDeparture"];
        };
        OpenDirectConversationRequest: {
            peer_id: components["schemas"]["Uuid"];
        };
        OpenTripConversationRequest: {
            trip_id: components["schemas"]["Uuid"];
        };
        SendConversationMessageRequest: {
            client_message_id: components["schemas"]["Uuid"];
            reply_to_message_id?: components["schemas"]["Uuid"];
            media_id?: components["schemas"]["Uuid"];
            attachment_ids?: components["schemas"]["Uuid"][];
            location?: components["schemas"]["ConversationLocation"];
            text?: string;
        } & ({
            text: string;
        } | {
            media_id: components["schemas"]["Uuid"];
        } | {
            attachment_ids: components["schemas"]["Uuid"][];
        } | {
            location: components["schemas"]["ConversationLocation"];
        });
        MarkConversationReadRequest: {
            through_message_id: components["schemas"]["Uuid"];
        };
        ConversationReadResult: {
            unread_count: number;
            read_position: components["schemas"]["ConversationReadPosition"];
            latest_position: string;
        };
        ConversationReadPosition: string | null;
        ConversationIdentity: {
            id: components["schemas"]["Uuid"];
            display_name: string;
            avatar: components["schemas"]["ProfileAvatar"] | null;
            is_online?: boolean;
        };
        ConversationReceiptStatus: "sent" | "delivered" | "read";
        ConversationReceiptMessageIds: components["schemas"]["Uuid"][];
        AcknowledgeConversationDeliveryRequest: {
            message_ids: components["schemas"]["ConversationReceiptMessageIds"];
        };
        ConversationReceiptSummary: {
            message_id: components["schemas"]["Uuid"];
            status: components["schemas"]["ConversationReceiptStatus"];
        };
        ConversationReceiptPage: {
            items: components["schemas"]["ConversationReceiptSummary"][];
        };
        ConversationReadersPage: {
            recipient_count: number | null;
            read_count: number | null;
            items: {
                user_id: components["schemas"]["Uuid"];
                identity: components["schemas"]["ConversationIdentity"] | null;
                read_at: string | null;
            }[];
            next_cursor: string | null;
        };
        ConversationMessage: {
            id: components["schemas"]["Uuid"];
            sender_id: components["schemas"]["Uuid"];
            text: string;
            created_at: string;
            position: string;
            client_message_id?: string;
            receipt_status?: components["schemas"]["ConversationReceiptStatus"];
            reply_to?: components["schemas"]["ConversationReply"];
            media?: components["schemas"]["ConversationMedia"];
            attachments?: components["schemas"]["ConversationAttachment"][];
            location?: components["schemas"]["ConversationLocation"];
        };
        ConversationAttachmentKind: "photo" | "pdf" | "video";
        ConversationAttachment: {
            id: components["schemas"]["Uuid"];
            kind: components["schemas"]["ConversationAttachmentKind"];
            name: string;
            size_bytes: number;
            content_type: "image/jpeg" | "image/png" | "image/webp" | "application/pdf" | "video/mp4";
            duration_ms?: number;
        };
        ConversationLocation: {
            latitude: number;
            longitude: number;
        };
        ConversationAttachmentFilterKind: "photo" | "pdf" | "video" | "location";
        ConversationMediaKind: "voice" | "video";
        ConversationMedia: {
            id: components["schemas"]["Uuid"];
            kind: components["schemas"]["ConversationMediaKind"];
            duration_ms: number;
            waveform?: number[];
            listened?: boolean;
        };
        ConversationMediaListened: {
            listened: true;
        };
        ConversationReply: {
            message_id: components["schemas"]["Uuid"];
            sender_id: components["schemas"]["Uuid"];
            text: string;
        };
        ConversationReactionEmoji: string;
        SetConversationReactionRequest: {
            emoji: components["schemas"]["ConversationReactionEmoji"] | null;
        };
        ConversationReactions: {
            message_id: components["schemas"]["Uuid"];
            own_emoji: components["schemas"]["ConversationReactionEmoji"] | null;
            items: {
                emoji: components["schemas"]["ConversationReactionEmoji"];
                count: number;
            }[];
        };
        ConversationReactionsPage: {
            items: components["schemas"]["ConversationReactions"][];
        };
        ConversationReactionPeoplePage: {
            items: {
                user_id: components["schemas"]["Uuid"];
                emoji: components["schemas"]["ConversationReactionEmoji"];
                identity?: components["schemas"]["ConversationIdentity"];
            }[];
            next_cursor: string | null;
        };
        ConversationUnreadCount: {
            unread_count: number;
        };
        DirectConversationAccess: {
            can_send: boolean | null;
        };
        ConversationSummary: {
            id: components["schemas"]["Uuid"];
            kind: "direct" | "trip";
            trip_id: string | null;
            peer_id: string | null;
            peer: components["schemas"]["ConversationIdentity"] | null;
            trip_title: string | null;
            trip_cover_id: string | null;
            activity_at: string;
            can_send: boolean | null;
            unread_count: number;
            read_position: components["schemas"]["ConversationReadPosition"];
            last_message: components["schemas"]["ConversationMessage"] | null;
        };
        ConversationPage: {
            items: components["schemas"]["ConversationSummary"][];
            next_cursor: string | null;
            groups_unavailable?: true;
        };
        ConversationMessagePage: {
            items: components["schemas"]["ConversationMessage"][];
            next_cursor: string | null;
            authors: {
                [key: string]: components["schemas"]["ConversationIdentity"];
            };
            read_position: components["schemas"]["ConversationReadPosition"];
        };
        ConversationListSearchRequest: {
            q: string;
            unread_only?: boolean;
            cursor?: string;
        };
        ConversationMessageSearchRequest: {
            q: string;
            author_id?: components["schemas"]["Uuid"];
            attachment_kind?: components["schemas"]["ConversationAttachmentFilterKind"];
            from?: string;
            until?: string;
            cursor?: string;
        };
        ConversationMessageSearchPage: {
            items: components["schemas"]["ConversationMessage"][];
            authors: {
                [key: string]: components["schemas"]["ConversationIdentity"];
            };
            next_cursor: string | null;
            total_count: number;
        };
        ConversationHistoryWindow: {
            items: components["schemas"]["ConversationMessage"][];
            authors: {
                [key: string]: components["schemas"]["ConversationIdentity"];
            };
            read_position: components["schemas"]["ConversationReadPosition"];
            older_cursor: string | null;
            newer_cursor: string | null;
        };
        ConversationAuthor: {
            user_id: components["schemas"]["Uuid"];
            identity: components["schemas"]["ConversationIdentity"] | null;
        };
        ConversationAuthorsPage: {
            items: components["schemas"]["ConversationAuthor"][];
            next_cursor: string | null;
        };
        ConversationParticipant: {
            user_id: components["schemas"]["Uuid"];
            identity: components["schemas"]["ConversationIdentity"] | null;
            role: "organizer" | "participant";
        };
        ConversationTripDetails: {
            roster_kind: "current" | "final";
            participants: components["schemas"]["ConversationParticipant"][];
            catalog_available: boolean;
        };
        ConversationDetails: {
            conversation: components["schemas"]["ConversationSummary"];
            trip: components["schemas"]["ConversationTripDetails"] | null;
        };
        AdminUserStatus: "active" | "blocked" | "unverified";
        AdminUser: {
            id: components["schemas"]["Uuid"];
            display_name: string;
            email: string | null;
            created_at: string;
            status: components["schemas"]["AdminUserStatus"];
        };
        AdminUserList: {
            items: components["schemas"]["AdminUser"][];
            has_more: boolean;
        };
        IdentityProfile: {
            id: components["schemas"]["Uuid"];
            display_name: string;
            bio: string | null;
            avatar: components["schemas"]["ProfileAvatar"] | null;
            csrf_token: string;
        };
        PublicIdentityProfile: {
            id: components["schemas"]["Uuid"];
            display_name: string;
            bio: string | null;
            avatar: components["schemas"]["ProfileAvatar"] | null;
        };
        SystemAvatar: components["schemas"]["ProfileAvatar"];
        ProfileAvatar: {
            id: components["schemas"]["Uuid"];
            url: string;
        };
        SystemAvatarList: {
            items: components["schemas"]["SystemAvatar"][];
        };
        RegisterIdentityRequest: {
            email: string;
            password: string;
            accepted_terms: true;
            terms_version?: string;
        };
        LoginIdentityRequest: {
            email: string;
            password: string;
        };
        IdentityEmailRequest: {
            email: string;
        };
        IdentityTokenRequest: {
            token: string;
        };
        IdentityAccountDeletionPreview: {
            operation_id: components["schemas"]["Uuid"];
            published_place_count: number;
            expires_at: string;
            status_token: string;
        };
        ConfirmIdentityDeletionRequest: {
            operation_id: components["schemas"]["Uuid"];
            password: string;
        };
        IdentityDeletionStatusRequest: {
            operation_id: components["schemas"]["Uuid"];
            status_token: string;
        };
        IdentityDeletionStatus: {
            operation_id: components["schemas"]["Uuid"];
            state: "awaiting_confirmation" | "processing" | "confirmation_required" | "completed";
        };
        ResetIdentityPasswordRequest: {
            token: string;
            password: string;
        };
        UpdateIdentityProfileRequest: {
            display_name?: string;
            bio?: string | null;
            avatar?: components["schemas"]["SelectIdentityAvatarRequest"] | components["schemas"]["RemoveCustomAvatarRequest"] | {
                content_type: "image/jpeg" | "image/png" | "image/webp";
                data_base64: string;
            };
        };
        RemoveCustomAvatarRequest: {
            remove_custom_id: components["schemas"]["Uuid"];
        };
        SelectIdentityAvatarRequest: {
            avatar_id: components["schemas"]["Uuid"];
        };
        Uuid: string;
        NullableUuid: components["schemas"]["Uuid"] | null;
        LonLat: {
            lon: number;
            lat: number;
        };
        Position: [
            number,
            number
        ];
        LineString: {
            type: "LineString";
            coordinates: components["schemas"]["Position"][];
        };
        TripTitle: string;
        TripText: string | null;
        TripAdmissionMode: "request" | "open";
        TripDifficulty: string | null;
        TripCalendarDate: string | null;
        TripTimezone: string | null;
        TripCapacity: number | null;
        TripCoverUpload: {
            content_type: "image/jpeg" | "image/png" | "image/webp";
            data_base64: string;
        } | null;
        EquipmentLibrary: {
            categories: {
                id: components["schemas"]["EquipmentCategoryId"];
                label: string;
                group: string;
            }[];
            items: components["schemas"]["EquipmentLibraryItem"][];
        };
        EquipmentCategoryId: "documents" | "clothing" | "hygiene" | "health" | "electronics" | "bags" | "food" | "orientation" | "camp" | "cooking" | "hiking" | "cycling" | "car" | "water" | "winter" | "city" | "family" | "other";
        PersonalEquipmentGroup: {
            id: components["schemas"]["Uuid"];
            label: string;
        };
        PersonalEquipmentGroupReference: {
            id: components["schemas"]["Uuid"];
        } | {
            label: string;
        };
        EquipmentLibraryItem: {
            id: components["schemas"]["Uuid"];
            label: string;
            scope: "system" | "personal";
            category: components["schemas"]["EquipmentCategoryId"];
            group?: components["schemas"]["PersonalEquipmentGroup"];
            subgroup?: components["schemas"]["PersonalEquipmentGroup"];
            icon?: components["schemas"]["EquipmentCategoryId"];
            code?: string;
            carry_scope?: "personal" | "group";
            travel_types?: string[];
            condition?: string | null;
            unit?: "pcs";
            is_active?: boolean;
        };
        CreatePersonalEquipmentRequest: {
            label: string;
            scope?: "personal";
            group?: components["schemas"]["PersonalEquipmentGroupReference"];
            subgroup?: components["schemas"]["PersonalEquipmentGroupReference"];
            icon?: components["schemas"]["EquipmentCategoryId"];
        };
        TripEquipment: components["schemas"]["TripEquipmentItem"][];
        TripEquipmentItem: {
            label: string;
            required: boolean;
        };
        CreateTripDraftRequest: {
            admission_mode?: components["schemas"]["TripAdmissionMode"];
            title: components["schemas"]["TripTitle"];
            description?: components["schemas"]["TripText"];
            start_date?: components["schemas"]["TripCalendarDate"];
            end_date?: components["schemas"]["TripCalendarDate"];
            timezone?: components["schemas"]["TripTimezone"];
            free_capacity?: components["schemas"]["TripCapacity"];
            difficulty?: components["schemas"]["TripDifficulty"];
            participation_rules?: components["schemas"]["TripText"];
            equipment?: components["schemas"]["TripEquipment"];
            cover?: components["schemas"]["TripCoverUpload"];
        };
        UpdateTripDraftRequest: {
            trip_revision_id: components["schemas"]["Uuid"];
            shift_day_dates?: boolean;
            visibility?: "public" | "private";
            admission_mode?: components["schemas"]["TripAdmissionMode"];
            title?: components["schemas"]["TripTitle"];
            description?: components["schemas"]["TripText"];
            start_date?: components["schemas"]["TripCalendarDate"];
            end_date?: components["schemas"]["TripCalendarDate"];
            timezone?: components["schemas"]["TripTimezone"];
            free_capacity?: components["schemas"]["TripCapacity"];
            difficulty?: components["schemas"]["TripDifficulty"];
            participation_rules?: components["schemas"]["TripText"];
            equipment?: components["schemas"]["TripEquipment"];
            cover?: components["schemas"]["TripCoverUpload"];
        };
        EnsureTripDayRouteRequest: {
            trip_revision_id: components["schemas"]["Uuid"];
        };
        TripDraftSummary: {
            cover_id?: components["schemas"]["NullableUuid"];
            trip_id: components["schemas"]["Uuid"];
            trip_revision_id: components["schemas"]["Uuid"];
            publication_id: components["schemas"]["NullableUuid"];
            visibility: "public" | "private";
            admission_mode: components["schemas"]["TripAdmissionMode"];
            title: components["schemas"]["TripTitle"];
            start_date: components["schemas"]["TripCalendarDate"];
            end_date: components["schemas"]["TripCalendarDate"];
        };
        MyTripDraftList: {
            items: components["schemas"]["TripDraftSummary"][];
            next_cursor: components["schemas"]["NullableUuid"];
        };
        TripDraft: {
            organization_id?: components["schemas"]["Uuid"];
            organization_publication_available?: boolean;
            cover_id?: components["schemas"]["NullableUuid"];
            published_manifest?: {
                trip_revision_id: components["schemas"]["Uuid"];
                routes: components["schemas"]["PublishRoute"][];
                poi_count: number;
            };
            trip_id: components["schemas"]["Uuid"];
            trip_revision_id: components["schemas"]["Uuid"];
            publication_id: components["schemas"]["NullableUuid"];
            admission_mode: components["schemas"]["TripAdmissionMode"];
            visibility: "public" | "private";
            lifecycle?: "planned" | "in_progress" | "completed" | "cancelled";
            title: components["schemas"]["TripTitle"];
            description: components["schemas"]["TripText"];
            start_date: components["schemas"]["TripCalendarDate"];
            end_date: components["schemas"]["TripCalendarDate"];
            timezone: components["schemas"]["TripTimezone"];
            free_capacity: components["schemas"]["TripCapacity"];
            difficulty: components["schemas"]["TripDifficulty"];
            participation_rules: components["schemas"]["TripText"];
            equipment: components["schemas"]["TripEquipment"];
            days: components["schemas"]["DraftDay"][];
        };
        DraftDay: {
            day_id: components["schemas"]["Uuid"];
            position: number;
            route_id: components["schemas"]["NullableUuid"];
            local_date: components["schemas"]["TripCalendarDate"];
            description: components["schemas"]["TripText"];
            notes: components["schemas"]["TripText"];
        };
        GeoBuildMode: "automatic" | "straight";
        GeoTransportMode: "car" | "bicycle" | "foot";
        GeoStoredBuildMode: "automatic" | "straight" | "verified";
        GeoStoredTransportMode: "car" | "bicycle" | "foot" | "ferry";
        VehicleFerrySchedule: {
            service_date: string;
            departure_at: string;
            arrival_at: string;
            boarding_cutoff_at: string;
            timezone: string;
            checked_at: string;
            valid_until?: string;
            source_url: string;
        };
        ReplaceRouteDraft: {
            route_revision_id: components["schemas"]["NullableUuid"];
            allow_gaps?: true;
            points: components["schemas"]["RoutePointInput"][];
            tracks: components["schemas"]["RouteTrackInput"][];
        };
        RouteObjectTextTarget: {
            kind: "point" | "track";
            id: components["schemas"]["Uuid"];
        };
        UpdateRouteObjectText: {
            route_revision_id: components["schemas"]["Uuid"];
            target: components["schemas"]["RouteObjectTextTarget"];
            changes: {
                name?: string;
                description?: string;
                schedule?: components["schemas"]["RoutePointSchedule"] | null;
                difficulty?: components["schemas"]["RouteTrackDifficulty"];
                surface_override?: components["schemas"]["RouteTrackSurfaceOverride"];
            };
        };
        UpdatedRouteObjectText: {
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
            target: components["schemas"]["RouteObjectTextTarget"];
            changes: {
                name?: string | null;
                description?: string | null;
                schedule?: components["schemas"]["RoutePointSchedule"] | null;
                difficulty?: components["schemas"]["RouteTrackDifficulty"];
                surface_override?: components["schemas"]["RouteTrackSurfaceOverride"];
            };
        };
        RestoreRouteDraft: {
            route_revision_id: components["schemas"]["NullableUuid"];
            target_revision_id: components["schemas"]["Uuid"];
        };
        TripDraftCopyCommand: {
            trip_revision_id: components["schemas"]["Uuid"];
            include_photos: boolean;
        };
        TripDraftCopyResult: {
            trip_id: components["schemas"]["Uuid"];
            omitted_poi_count: number;
            copied_photo_count: number;
            omitted_photo_count: number;
            cover_copied: boolean;
            cover_omitted: boolean;
            ferry_day_numbers: number[];
        };
        RouteDayCopyCommand: {
            trip_revision_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
            include_photos: boolean;
        };
        RouteDayCopyResult: {
            trip_id: components["schemas"]["Uuid"];
            day_id: components["schemas"]["Uuid"];
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
            omitted_poi_count: number;
            copied_photo_count: number;
            omitted_photo_count: number;
        };
        RouteElevationCommand: {
            route_revision_id: components["schemas"]["Uuid"];
        };
        RouteTrackDeletionCommand: {
            route_revision_id: components["schemas"]["Uuid"];
            track_id: components["schemas"]["Uuid"];
        };
        RouteTrackDeletionPreview: {
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
            track_id: components["schemas"]["Uuid"];
            removed_point_ids: components["schemas"]["Uuid"][];
            remaining_point_ids: components["schemas"]["Uuid"][];
            gap: {
                start_point_id: components["schemas"]["Uuid"];
                end_point_id: components["schemas"]["Uuid"];
            } | null;
        };
        RouteGapConnectionCommand: {
            route_revision_id: components["schemas"]["Uuid"];
            start_point_id: components["schemas"]["Uuid"];
            end_point_id: components["schemas"]["Uuid"];
            build_mode: components["schemas"]["GeoBuildMode"];
            transport_mode: components["schemas"]["GeoTransportMode"];
        };
        RouteReorderCommand: {
            route_revision_id: components["schemas"]["Uuid"];
            preview_geometry_fingerprint?: string;
            point_ids: components["schemas"]["Uuid"][];
            connections: components["schemas"]["RouteReorderConnection"][];
        };
        RouteReorderConnection: {
            start_point_id: components["schemas"]["Uuid"];
            end_point_id: components["schemas"]["Uuid"];
            build_mode: components["schemas"]["GeoBuildMode"];
            transport_mode: components["schemas"]["GeoTransportMode"];
            source_track_ids?: components["schemas"]["Uuid"][];
            media_ids?: components["schemas"]["Uuid"][];
            name?: string;
            description?: string;
        };
        RoutePointSchedule: {
            local_date: components["schemas"]["TripCalendarDate"];
            local_time: string;
            timezone: string;
        };
        RoutePointInput: {
            point_id?: components["schemas"]["Uuid"];
            position: components["schemas"]["LonLat"];
            poi_id?: components["schemas"]["Uuid"];
            name?: string;
            description?: string;
            schedule?: components["schemas"]["RoutePointSchedule"] | null;
        };
        RouteTrackInput: {
            track_id?: components["schemas"]["Uuid"];
            start_point_index?: number;
            build_mode: components["schemas"]["GeoBuildMode"];
            transport_mode: components["schemas"]["GeoTransportMode"];
            rebuild_preserved_geometry?: true;
            confirm_snap?: {
                from: components["schemas"]["LonLat"];
                to: components["schemas"]["LonLat"];
                graph_version: string;
            };
            name?: string;
            description?: string;
        };
        AiTripDialogRequest: {
            messages: {
                role: "user" | "assistant";
                text: string;
            }[];
            version_token?: string;
            crossing_context?: {
                crossing_id?: components["schemas"]["Uuid"];
                date?: string;
            };
            road_trip_token?: string;
            road_trip_position?: components["schemas"]["LonLat"];
            road_trip_offer_ids?: components["schemas"]["Uuid"][];
        };
        AiTripDialogInterpretation: {
            action: "plan";
            city?: string;
            country?: string;
            origin?: {
                city: string;
                country?: string;
            } | {
                nearby: true;
            };
            interests?: ("culture" | "city_walks")[];
            place_types?: components["schemas"]["AiPlaceType"][];
            avoid_borders?: boolean;
            days?: number;
            duration_scope?: "trip" | "destination";
            transport_mode?: "foot" | "bicycle";
        } | {
            action: "update";
            interests?: ("culture" | "city_walks")[];
            place_types?: components["schemas"]["AiPlaceType"][];
            avoid_borders?: boolean;
            days?: number;
            duration_scope?: "trip" | "destination";
            transport_mode?: "foot" | "bicycle";
        } | {
            action: "add_place";
            day: number;
            place_id: components["schemas"]["Uuid"];
            after_stop_id: components["schemas"]["Uuid"];
        } | {
            action: "clarify";
            reason: "destination" | "place" | "request" | "duration" | "intercity_bicycle";
        } | {
            action: "answer";
            reason: "directions" | "border_documents";
        } | components["schemas"]["AiCrossingStatus"] | {
            action: "unchanged";
            reason: "borders";
        } | {
            action: "unsupported";
        } | {
            action: "road_trip";
            context_token: string;
            context: components["schemas"]["AiRoadTripContext"];
            requires_preview?: true;
            question?: "origin" | "confirm_origin" | "destination_city" | "duration" | "return" | "budget" | "currency" | "fuel_in_budget" | "fuel_type" | "consumption";
            origin_suggestion?: string;
            ferry_offer?: {
                name: string;
            };
            ferry_question?: "service_date" | "return_date" | "vehicle";
        };
        AiCrossingStatus: {
            action: "crossing_status";
            status: "unknown" | "planned" | "scheduled" | "reported_open" | "reported_closed";
            question?: "crossing" | "date";
            crossing_id?: components["schemas"]["Uuid"];
            name?: string;
            kind?: "ice_road" | "ferry";
            date?: string;
            planned_opening?: string;
            max_vehicle_mass_kg?: number;
            source?: {
                name: string;
                url: string;
                published_on?: string;
                checked_at?: string;
            };
            departures?: {
                from: string;
                to: string;
                time: string;
            }[];
        };
        AiRoadTripContext: {
            origin?: string;
            destination?: string;
            destination_country?: string;
            suggest_stops?: boolean;
            ferry_requested?: true;
            stops?: {
                name: string;
                visit_minutes?: number;
            }[];
            duration_days?: number;
            round_trip?: boolean;
            sightseeing?: boolean;
            max_city_days?: number;
            skip_uninteresting_cities?: boolean;
            max_detour_km?: number;
            budget_amount?: number;
            budget_currency?: "RUB" | "USD" | "EUR";
            budget_limit?: true;
            budget_open?: true;
            visits_total?: components["schemas"]["AiRoadTripExpenseTotal"];
            road_fees_total?: components["schemas"]["AiRoadTripExpenseTotal"];
            party_size?: number;
            accommodation_class?: components["schemas"]["AiRoadTripAccommodationClass"];
            food_in_budget?: boolean;
            food_lunches?: number | "daily";
            fuel_in_budget?: boolean;
            fuel_type?: "gasoline" | "diesel" | "lpg" | "electric";
            fuel_grade?: "92" | "95" | "98" | "100";
            consumption_per_100km?: number;
            consumption_estimate?: true;
        };
        AiRoadTripExpenseTotal: {
            amount: number;
            currency: "RUB" | "USD" | "EUR";
        };
        AiRoadTripAccommodationClass: "motel" | "hotel_2" | "hotel_3" | "hotel_4_5" | "hostel";
        AiRoadTripAffordability: {
            remaining_amount: number;
            unknown_expenses: boolean;
            lodging_options: {
                accommodation_class: components["schemas"]["AiRoadTripAccommodationClass"];
                estimated_total: number;
                source_url: string;
                checked_at: string;
            }[];
            lunch_ceiling_per_person?: number;
        };
        AiTripPreviewRequest: {
            origin?: {
                city: string;
                country?: string;
            } | {
                position: components["schemas"]["LonLat"];
            };
            city?: string;
            country?: string;
            days: number;
            duration_scope?: "trip" | "destination";
            transport_mode: "foot" | "bicycle";
            avoid_borders?: boolean;
            interests: ("culture" | "city_walks")[];
            place_types?: components["schemas"]["AiPlaceType"][];
        };
        AiPlaceType: "cafe" | "coffee_shop" | "hotel";
        AiTripSuggestedPlace: {
            id: components["schemas"]["Uuid"];
            name: string;
            category: components["schemas"]["AiPlaceType"];
            position: components["schemas"]["LonLat"];
            source_url: string;
        };
        AiTripPreview: {
            city: string;
            country?: string;
            center?: components["schemas"]["LonLat"];
            transport_mode: "foot" | "bicycle";
            origin_city?: string;
            road_trip?: components["schemas"]["AiRoadTripPreviewDetails"];
            overnight_base_unavailable?: true;
            avoid_borders?: true;
            border_data?: "available" | "incomplete";
            borders?: {
                from: string;
                to: string;
            }[];
            version_id: components["schemas"]["Uuid"];
            version_token: string;
            expires_at: string;
            days: {
                day: number;
                area: string;
                local_date?: string;
                stops: {
                    id: components["schemas"]["Uuid"];
                    name: string;
                    category: string;
                    position: components["schemas"]["LonLat"];
                    source_url?: string;
                    can_reposition?: true;
                    can_insert_after?: false;
                    visit_minutes?: number;
                }[];
                suggestions?: components["schemas"]["AiTripSuggestedPlace"][];
                geometry: components["schemas"]["GeoCoordinates"];
                distance_m: number;
                duration_s: number;
                graph_version: string;
                driving_duration_s?: number;
                walking_duration_s?: number;
                cycling_duration_s?: number;
                ferry_duration_s?: number;
                ferry_wait_duration_s?: number;
                segments?: {
                    transport_mode: components["schemas"]["GeoStoredTransportMode"];
                    geometry: components["schemas"]["GeoCoordinates"];
                    ferry?: components["schemas"]["VehicleFerrySchedule"];
                }[];
            }[];
        };
        AiRoadTripPreviewDetails: {
            requested_days?: number;
            round_trip: boolean;
            sightseeing_requested?: true;
            save_unavailable?: "duration" | "budget" | "stops" | "ferry";
            ferry_status?: "confirmed" | "unconfirmed" | "does_not_fit";
            requested_stops_added_m?: number;
            stop_offers?: {
                place_id: components["schemas"]["Uuid"];
                name: string;
                source_url: string;
                category: string;
                position: components["schemas"]["LonLat"];
                distance_from_route_m: number;
                added_distance_m: number;
            }[];
            unresolved_stops?: {
                name: string;
                reason: "not_found" | "ambiguous" | "unreachable";
                options?: string[];
            }[];
            detours: {
                place_id: components["schemas"]["Uuid"];
                distance_from_route_m: number;
                added_distance_m: number;
            }[];
            budget: {
                currency?: "RUB" | "USD" | "EUR";
                requested_amount?: number;
                limit: boolean;
                status: "partial" | "over_limit" | "limit_unverified";
                nights: number;
                party_size?: number;
                accommodation_class?: components["schemas"]["AiRoadTripAccommodationClass"];
                accommodation_inputs_needed?: true;
                lunches_per_traveler?: number;
                food_inputs_needed?: true;
                road_toll?: "present" | "absent";
                road_tariff_url?: string;
                visit_costs?: {
                    name: string;
                    amount?: number;
                    currency?: "RUB" | "USD" | "EUR";
                    source_url?: string;
                    checked_at?: string;
                }[];
                estimated_subtotal?: number;
                affordability?: components["schemas"]["AiRoadTripAffordability"];
                lines: {
                    category: "fuel" | "accommodation" | "food" | "visits" | "road_fees" | "ferry";
                    status: "unknown" | "estimated" | "excluded";
                    entered_by_traveler?: true;
                    amount?: number;
                    quantity?: number;
                    unit?: "l" | "kwh";
                    source_url?: string;
                    checked_at?: string;
                }[];
            };
        };
        AiTripPreviewRecalculationRequest: {
            version_token: string;
            day: number;
            place_id: components["schemas"]["Uuid"];
            after_stop_id?: components["schemas"]["Uuid"];
        };
        AiTripPreviewPlacesRequest: {
            version_token: string;
            day?: number;
            place_id?: components["schemas"]["Uuid"];
        };
        AiTripPreviewPlaces: {
            places: {
                id: components["schemas"]["Uuid"];
                poi_id?: components["schemas"]["Uuid"];
                overture_match?: {
                    release: string;
                    status?: "temporarily_closed" | "permanently_closed";
                };
                opening_hours?: string;
                description?: string;
                description_source_url?: string;
                photos?: {
                    url: string;
                    source_url: string;
                    credit: string;
                }[];
                source_url?: string;
                checked_at?: string;
            }[];
        };
        AiTripPreviewConfirmationRequest: {
            version_token: string;
        };
        AiTripPreviewConfirmation: {
            version_id: components["schemas"]["Uuid"];
            trip_id: components["schemas"]["Uuid"];
        };
        RouteTrackPreviewRequest: {
            from: components["schemas"]["LonLat"];
            to: components["schemas"]["LonLat"];
            transport_mode: components["schemas"]["GeoTransportMode"];
            build_mode: components["schemas"]["GeoBuildMode"];
        };
        RouteTrackPreview: {
            status: "available" | "unavailable";
            reason?: "no_edge" | "disconnected" | "outside_coverage";
            from: components["schemas"]["RoutePreviewEnd"];
            to: components["schemas"]["RoutePreviewEnd"];
            geometry: components["schemas"]["GeoCoordinates"] | null;
            distance_m: number | null;
            duration_s: number | null;
            provider: string | null;
            graph_version: string | null;
            alternatives: components["schemas"]["RoutePreviewAlternative"][];
            elevation_profile?: components["schemas"]["TrackElevation"];
        };
        GeoCoordinates: [
            number,
            number
        ][];
        RoutePreviewEnd: {
            requested: components["schemas"]["LonLat"];
            snapped: components["schemas"]["LonLat"] | null;
            distance_m: number | null;
        };
        RoutePreviewAlternative: {
            build_mode: components["schemas"]["GeoBuildMode"];
            transport_mode: components["schemas"]["GeoTransportMode"];
            geometry: components["schemas"]["GeoCoordinates"];
            distance_m: number;
            duration_s: number | null;
            connection?: "snapped_finish";
            warning?: "unverified_passability";
        };
        PoiCategories: {
            items: {
                category_id: components["schemas"]["Uuid"];
                code: string;
                label: string;
            }[];
        };
        CreatePoiRequest: {
            category_id: components["schemas"]["Uuid"];
            name: string;
            description?: string | null;
            position: components["schemas"]["LonLat"];
            visibility: "global" | "private" | "trip";
            scope_trip_id?: components["schemas"]["Uuid"];
            duplicate_confirmation?: {
                review_token: string;
                reason?: string;
            };
        };
        RouteDraftView: {
            mode: "complete";
            draft: components["schemas"]["RouteDraft"];
        } | components["schemas"]["RouteDraftOverview"];
        RouteDraftReadContext: {
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
        };
        RouteDraftOverview: components["schemas"]["RouteDraftReadContext"] & {
            mode: "viewport";
            bounds: components["schemas"]["PublicRouteBounds"];
            overview: components["schemas"]["LineString"][];
            start: components["schemas"]["PublicRoutePoint"];
            finish: components["schemas"]["PublicRoutePoint"];
            transport_mode: components["schemas"]["GeoStoredTransportMode"] | null;
        };
        RouteDraftScheme: components["schemas"]["RouteDraftReadContext"] & {
            points: {
                point_id: components["schemas"]["Uuid"];
                position: components["schemas"]["LonLat"];
                name?: string;
            }[];
            tracks: {
                track_id: components["schemas"]["Uuid"];
                start_point_id: components["schemas"]["Uuid"];
                end_point_id: components["schemas"]["Uuid"];
                name?: string;
                transport_mode: components["schemas"]["GeoStoredTransportMode"];
                build_mode: components["schemas"]["GeoStoredBuildMode"];
                ferry?: components["schemas"]["VehicleFerrySchedule"];
                status: "ready" | "needs_rebuild";
                distance_m: number;
                bounds: components["schemas"]["PublicRouteBounds"];
                geometry_preserved?: boolean;
                difficulty?: components["schemas"]["RouteTrackDifficulty"];
                surface_override?: components["schemas"]["RouteTrackSurfaceOverride"];
            }[];
        };
        RouteDraftGeometryFragment: {
            track_id: components["schemas"]["Uuid"];
            geometry: components["schemas"]["LineString"];
            transport_mode: components["schemas"]["GeoStoredTransportMode"];
            distance_m: number;
            part: number;
            dashed: boolean;
        };
        RouteDraftGeometry: components["schemas"]["RouteDraftReadContext"] & {
            coverage: components["schemas"]["PublicRouteBounds"];
            points: components["schemas"]["PublicRoutePoint"][];
            tracks: components["schemas"]["RouteDraftGeometryFragment"][];
            next_cursor: string | null;
        };
        RouteFileFormat: "gpx" | "geojson";
        RouteFileContents: string;
        RouteFileInput: {
            format: components["schemas"]["RouteFileFormat"];
            contents: components["schemas"]["RouteFileContents"];
        };
        RouteFilePreview: {
            segments: {
                name?: string;
                geometry: components["schemas"]["LineString"];
            }[];
            ignored: ("elevation" | "time" | "other_features")[];
        };
        ImportRouteFile: {
            format: components["schemas"]["RouteFileFormat"];
            contents: components["schemas"]["RouteFileContents"];
            route_revision_id: components["schemas"]["NullableUuid"];
            transport_mode: components["schemas"]["GeoTransportMode"];
        };
        ExportedRouteFile: {
            contents: string;
        };
        RouteDraft: components["schemas"]["ReadableRouteDraft"] | components["schemas"]["RestrictedRouteDraft"];
        ReadableRouteDraft: {
            availability: "available";
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["NullableUuid"];
            trip_type: "car" | "bicycle" | "foot" | "combined" | null;
            points: components["schemas"]["RoutePoint"][];
            tracks: components["schemas"]["Track"][];
        };
        RouteReorderPreview: {
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
            geometry_fingerprint: string;
            points: components["schemas"]["RoutePoint"][];
            tracks: components["schemas"]["Track"][];
        };
        RestrictedRouteDraft: {
            availability: "geometry_restricted";
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
        };
        RoutePoint: {
            point_id: components["schemas"]["Uuid"];
            position: components["schemas"]["LonLat"];
            poi_id?: components["schemas"]["Uuid"];
            requested_position?: components["schemas"]["LonLat"];
            snapped_position?: components["schemas"]["LonLat"];
            name?: string;
            description?: string;
            schedule?: components["schemas"]["RoutePointSchedule"];
        };
        Track: {
            track_id: components["schemas"]["Uuid"];
            start_point_id: components["schemas"]["Uuid"];
            end_point_id: components["schemas"]["Uuid"];
            geometry: components["schemas"]["LineString"];
            status: "ready" | "needs_rebuild";
            geometry_preserved?: boolean;
            build_mode: components["schemas"]["GeoStoredBuildMode"];
            transport_mode: components["schemas"]["GeoStoredTransportMode"];
            ferry?: components["schemas"]["VehicleFerrySchedule"];
            distance_m: number;
            ascent_m: number | null;
            descent_m: number | null;
            min_elevation_m: number | null;
            max_elevation_m: number | null;
            estimated_duration_s?: number;
            routing_provider?: string;
            route_source_version?: string;
            elevation_profile?: components["schemas"]["TrackElevation"];
            name?: string;
            description?: string;
            difficulty?: components["schemas"]["RouteTrackDifficulty"];
            surface_override?: components["schemas"]["RouteTrackSurfaceOverride"];
        };
        RouteTrackDifficulty: "easy" | "medium" | "hard" | null;
        RouteTrackSurfaceOverride: "asphalt" | "gravel" | "dirt" | "forest" | "sand" | "rock" | "water" | "mixed" | null;
        TrackElevation: {
            ascent_m: number | null;
            descent_m: number | null;
            min_elevation_m: number | null;
            max_elevation_m: number | null;
            profile: {
                distance_m: number;
                elevation_m: number | null;
            }[];
            source: "copernicus-dem-glo-30-public" | null;
            version: string | null;
            covered_distance_m: number;
            vertical_datum: "EGM2008" | null;
            method: string | null;
        };
        SplitCommand: {
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
            split_position: components["schemas"]["LonLat"];
        };
        SplitResult: {
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
            point_id: components["schemas"]["Uuid"];
            track_ids: components["schemas"]["Uuid"][];
        };
        MergeCommand: {
            route_revision_id: components["schemas"]["Uuid"];
            point_id: components["schemas"]["Uuid"];
            build_mode: components["schemas"]["GeoBuildMode"];
            transport_mode: components["schemas"]["GeoTransportMode"];
            name?: string;
            description?: string;
            media_ids: components["schemas"]["Uuid"][];
        };
        MergeResult: {
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
            track_id: components["schemas"]["Uuid"];
        };
        PublishCommand: {
            trip_revision_id: components["schemas"]["Uuid"];
            routes: components["schemas"]["PublishRoute"][];
            poi_ids: components["schemas"]["Uuid"][];
        };
        PublishRoute: {
            day_id: components["schemas"]["Uuid"];
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
        };
        PublicationPending: {
            operation_id: components["schemas"]["Uuid"];
            status: "pending";
        };
        PublicationSucceeded: {
            operation_id: components["schemas"]["Uuid"];
            status: "succeeded";
            publication_id: components["schemas"]["Uuid"];
            trip_revision_id: components["schemas"]["Uuid"];
        };
        PublicationFailed: {
            operation_id: components["schemas"]["Uuid"];
            status: "failed";
            code: "TRIP_REVISION_CONFLICT" | "ROUTE_REVISION_CONFLICT" | "ROUTE_NOT_READY" | "POI_PUBLICATION_RESTRICTED" | "PUBLICATION_PRECONDITION_FAILED" | "PUBLICATION_CANCELLED" | "PUBLICATION_TIMED_OUT";
        };
        PublicationTerminal: components["schemas"]["PublicationSucceeded"] | components["schemas"]["PublicationFailed"];
        PublicationOperation: components["schemas"]["PublicationPending"] | components["schemas"]["PublicationSucceeded"] | components["schemas"]["PublicationFailed"];
        UnpublishCommand: {
            trip_revision_id: components["schemas"]["Uuid"];
            publication_id: components["schemas"]["NullableUuid"];
        };
        UnpublishResult: {
            publication_id: null;
            trip_revision_id: components["schemas"]["Uuid"];
        };
        PublicOrganizer: {
            id: components["schemas"]["Uuid"];
            display_name: string;
            presence?: "online" | "offline";
            avatar: components["schemas"]["ProfileAvatar"] | null;
        };
        FriendsKind: "friends" | "incoming" | "sent";
        FriendsPage: {
            viewer_id: components["schemas"]["Uuid"];
            items: {
                user: components["schemas"]["PublicOrganizer"];
                request_id: components["schemas"]["NullableUuid"];
                rating: components["schemas"]["OrganizerRating"];
            }[];
            next_cursor: components["schemas"]["NullableUuid"];
        };
        FriendRequestCount: {
            viewer_id: components["schemas"]["Uuid"];
            count: number;
        };
        FriendshipState: {
            viewer_id: components["schemas"]["Uuid"];
            state: "none" | "incoming" | "sent" | "friends";
        };
        FriendRequestAction: "accept" | "decline" | "revoke";
        TripInvitationLink: {
            viewer_id: components["schemas"]["Uuid"];
            invitation_id: components["schemas"]["NullableUuid"];
            can_create: boolean;
        };
        TripMeeting: {
            at: string;
            timezone: string;
        };
        ApplicationEmailPreferences: {
            available: boolean;
            application_requests: boolean;
        };
        UpdateApplicationEmailPreferences: {
            application_requests: boolean;
        };
        ChatEmailPreferences: {
            available: boolean;
            enabled: boolean;
        };
        UpdateChatEmailPreferences: {
            enabled: boolean;
        };
        PoiActivityPreferences: {
            enabled: boolean;
        };
        PoiAuthorSubscriptionPreferences: {
            enabled: boolean;
        };
        ChatPushDestination: {
            conversation_id: components["schemas"]["Uuid"];
            media_kind?: components["schemas"]["ConversationMediaKind"];
            attachment_kind?: "attachments" | "location";
        };
        NotificationPushConfiguration: {
            public_key: string | null;
        };
        NotificationPushSubscriptionState: {
            enabled: boolean;
        };
        NotificationPushSubscription: {
            endpoint: string;
            keys: {
                p256dh: string;
                auth: string;
            };
        };
        NotificationItem: components["schemas"]["MeetingReminderNotificationItem"] | components["schemas"]["TripApplicationNotificationItem"] | components["schemas"]["TripParticipationConfirmationNotificationItem"] | components["schemas"]["TripApplicationDeclineNotificationItem"] | components["schemas"]["TripParticipationRemovalNotificationItem"] | components["schemas"]["TripDepartureCancellationNotificationItem"] | components["schemas"]["TripDepartureRescheduleNotificationItem"] | components["schemas"]["TripFriendInvitationNotificationItem"] | components["schemas"]["PoiCommentNotificationItem"] | components["schemas"]["PoiActivitySummaryNotificationItem"] | components["schemas"]["PoiAuthorPublicationNotificationItem"];
        MeetingReminderNotificationItem: {
            id: components["schemas"]["Uuid"];
            kind: "trip_meeting_reminder";
            trip_id: components["schemas"]["Uuid"];
            trip_title: string;
            meeting: components["schemas"]["TripMeeting"];
            lead_hours: 24 | 5 | 1;
            created_at: string;
            read_at: string | null;
        };
        TripApplicationNotificationItem: {
            id: components["schemas"]["Uuid"];
            kind: "trip_application_created";
            trip_id: components["schemas"]["Uuid"];
            trip_title: string;
            applicant_name: string | null;
            created_at: string;
            read_at: string | null;
        };
        TripParticipationConfirmationNotificationItem: {
            id: components["schemas"]["Uuid"];
            kind: "trip_participant_confirmed";
            trip_id: components["schemas"]["Uuid"];
            trip_title: string;
            created_at: string;
            read_at: string | null;
        };
        TripApplicationDeclineNotificationItem: {
            id: components["schemas"]["Uuid"];
            kind: "trip_application_declined";
            trip_id: components["schemas"]["Uuid"];
            trip_title: string;
            created_at: string;
            read_at: string | null;
        };
        TripParticipationRemovalNotificationItem: {
            id: components["schemas"]["Uuid"];
            kind: "trip_participant_removed";
            trip_id: components["schemas"]["Uuid"];
            trip_title: string;
            created_at: string;
            read_at: string | null;
        };
        TripDepartureCancellationNotificationItem: {
            id: components["schemas"]["Uuid"];
            kind: "trip_departure_cancelled";
            trip_id: components["schemas"]["Uuid"];
            trip_title: string;
            start_date: string;
            end_date: string;
            explanation: string | null;
            created_at: string;
            read_at: string | null;
        };
        TripDepartureRescheduleNotificationItem: {
            id: components["schemas"]["Uuid"];
            kind: "trip_departure_rescheduled";
            trip_id: components["schemas"]["Uuid"];
            trip_title: string;
            start_date: string;
            end_date: string;
            new_start_date: string;
            new_end_date: string;
            explanation: string | null;
            created_at: string;
            read_at: string | null;
        };
        TripFriendInvitationNotificationItem: {
            id: components["schemas"]["Uuid"];
            kind: "trip_friend_invitation";
            invitation_id: components["schemas"]["Uuid"];
            trip_id: components["schemas"]["Uuid"];
            trip_title: string;
            organizer_name: string | null;
            created_at: string;
            read_at: string | null;
        };
        PoiCommentNotificationItem: {
            id: components["schemas"]["Uuid"];
            kind: "poi_comment";
            poi_id: components["schemas"]["Uuid"];
            poi_name: string;
            comment_id: components["schemas"]["Uuid"];
            created_at: string;
            read_at: string | null;
        };
        PoiActivitySummaryNotificationItem: {
            id: components["schemas"]["Uuid"];
            kind: "poi_likes" | "poi_trip_additions";
            poi_id: components["schemas"]["Uuid"];
            poi_name: string;
            created_at: string;
            read_at: string | null;
        };
        PoiAuthorPublicationNotificationItem: {
            id: components["schemas"]["Uuid"];
            kind: "poi_author_first_publication";
            poi_id: components["schemas"]["Uuid"];
            poi_name: string;
            author_name: string | null;
            created_at: string;
            read_at: string | null;
        };
        NotificationPage: {
            viewer_id: components["schemas"]["Uuid"];
            items: components["schemas"]["NotificationItem"][];
            next_cursor: string | null;
            unread_count: number;
        };
        TripInvitation: {
            trip_id: components["schemas"]["Uuid"];
            title: string;
            start_date: components["schemas"]["TripCalendarDate"];
            end_date: components["schemas"]["TripCalendarDate"];
            meeting?: components["schemas"]["TripMeeting"];
            cover_id: components["schemas"]["NullableUuid"];
            trip_type: "foot" | "bicycle" | "car" | "combined" | null;
            organizer: components["schemas"]["PublicOrganizer"] | null;
            available_seats: number | null;
            admission_mode: components["schemas"]["TripAdmissionMode"];
            viewer_id: components["schemas"]["NullableUuid"];
            participation_status: "owner" | "pending" | "joined" | null;
        };
        TripFriendInvitationCandidateVersion: string;
        TripFriendInvitationCandidatesPage: {
            viewer_id: components["schemas"]["Uuid"];
            items: {
                user: components["schemas"]["PublicOrganizer"];
                status: "available" | "sent" | "declined" | "pending" | "joined";
                candidate_version: components["schemas"]["TripFriendInvitationCandidateVersion"];
                invitation_id: components["schemas"]["NullableUuid"];
            }[];
            next_cursor: string | null;
        };
        SendTripFriendInvitationRequest: {
            recipient_user_id: components["schemas"]["Uuid"];
            candidate_version: components["schemas"]["TripFriendInvitationCandidateVersion"];
        };
        TripFriendInvitationSendResult: {
            invitation_id: components["schemas"]["Uuid"];
            status: "sent" | "accepted" | "declined" | "revoked" | "closed";
        };
        TripFriendInvitationTrip: {
            trip_id: components["schemas"]["Uuid"];
            title: components["schemas"]["TripTitle"];
            start_date: components["schemas"]["TripCalendarDate"];
            end_date: components["schemas"]["TripCalendarDate"];
            trip_type: "foot" | "bicycle" | "car" | "combined" | null;
            cover_id: components["schemas"]["NullableUuid"];
            organizer: components["schemas"]["PublicOrganizer"] | null;
        };
        TripFriendInvitationAction: "apply" | "accept" | "decline";
        TripFriendInvitation: {
            invitation_id: components["schemas"]["Uuid"];
            viewer_id: components["schemas"]["Uuid"];
            trip: components["schemas"]["TripFriendInvitationTrip"];
            status: "sent" | "accepted" | "declined";
            admission_mode: components["schemas"]["TripAdmissionMode"];
            available_seats: number | null;
            result_status: "pending" | "joined" | null;
            participation_status: "pending" | "joined" | null;
            allowed_actions: components["schemas"]["TripFriendInvitationAction"][];
        };
        RespondToTripFriendInvitationRequest: {
            action: components["schemas"]["TripFriendInvitationAction"];
        };
        TripFriendInvitationResponseResult: {
            invitation_id: components["schemas"]["Uuid"];
            status: "accepted" | "declined";
            result_status: "pending" | "joined" | null;
        };
        TripRoster: {
            viewer_id: components["schemas"]["Uuid"];
            can_manage: boolean;
            can_accept: boolean;
            occupied_slots: number;
            capacity: components["schemas"]["TripCapacity"];
            items: {
                id: components["schemas"]["Uuid"];
                user_id: components["schemas"]["Uuid"];
                status: "pending" | "joined";
                profile: components["schemas"]["PublicOrganizer"] | null;
            }[];
        };
        TripFavoriteState: {
            viewer_id: components["schemas"]["Uuid"];
            saved: boolean;
        };
        AccountOverview: {
            viewer_id: components["schemas"]["Uuid"];
            trips: components["schemas"]["ProfileTripCounts"];
            rating: components["schemas"]["OrganizerRating"];
            level: components["schemas"]["TravelerLevel"];
            achievements: components["schemas"]["ProfileAchievementGroups"];
            poi_expert_progress?: components["schemas"]["PoiExpertProgress"];
            poi_favorite_progress?: components["schemas"]["PoiFavoriteProgress"];
            poi_guide_progress?: components["schemas"]["PoiGuideProgress"];
        };
        VisitingProfile: {
            viewer_id: components["schemas"]["Uuid"];
            profile: components["schemas"]["PublicIdentityProfile"];
            overview: components["schemas"]["PublicProfileOverview"];
            presence?: "online" | "offline";
        };
        PublicProfileOverview: {
            trips: components["schemas"]["ProfileTripCounts"] | null;
            rating: components["schemas"]["OrganizerRating"];
            level: components["schemas"]["TravelerLevel"] | null;
            achievements: components["schemas"]["ProfileAchievementGroups"] | null;
            poi_expert?: components["schemas"]["PublicPoiExpertGrade"];
        };
        PublicPoiExpertGrade: {
            code: "poi_expert";
            grade: 1 | 2 | 3;
        };
        PoiExpertProgress: {
            code: "poi_expert";
            state: "current" | "stale";
            progress: number;
            grade: 1 | 2 | 3 | null;
            next_threshold: 3 | 10 | 25 | null;
            calculated_at: string;
        } | {
            code: "poi_expert";
            state: "pending" | "unavailable";
            progress: null;
            grade: null;
            next_threshold: null;
            calculated_at: null;
        };
        PoiFavoriteProgress: {
            code: "poi_favorite";
            state: "current" | "stale";
            progress: number;
            grade: 1 | 2 | 3 | null;
            next_threshold: 10 | 50 | 150 | null;
            calculated_at: string;
        } | {
            code: "poi_favorite";
            state: "pending" | "unavailable";
            progress: null;
            grade: null;
            next_threshold: null;
            calculated_at: null;
        };
        PoiGuideProgress: {
            code: "poi_guide";
            state: "current" | "stale";
            progress: number;
            grade: 1 | 2 | 3 | null;
            next_threshold: 5 | 20 | 50 | null;
            calculated_at: string;
        } | {
            code: "poi_guide";
            state: "pending" | "unavailable";
            progress: null;
            grade: null;
            next_threshold: null;
            calculated_at: null;
        };
        ProfileTripCounts: {
            created: number;
            planned: number;
            in_progress: number;
            completed: number;
            archived: number;
        };
        OrganizerRating: {
            average: number | null;
            count: number;
        };
        TravelerLevel: {
            code: "novice" | "seeker" | "traveler" | "seasoned" | "pro" | "expert";
            completed: number;
            next_at: number | null;
        };
        ProfileAchievementGroups: {
            group: "travel" | "friends" | "cartography" | "organizing";
            progress: number;
            earned: components["schemas"]["AccountAchievementGrade"][];
            next: components["schemas"]["AccountAchievementGrade"] | null;
        }[];
        AccountAchievementGrade: {
            code: "first_trip" | "on_the_road_1" | "on_the_road_2" | "on_the_road_3" | "on_the_road_4" | "first_friend" | "sociable" | "life_of_the_party" | "cartographer_1" | "cartographer_2" | "cartographer_3" | "cartographer_4" | "guide_1" | "guide_2" | "guide_3" | "guide_4";
            threshold: number;
        };
        TripReviewInput: {
            stars: number;
            text: string;
        };
        TripReview: {
            id: components["schemas"]["Uuid"];
            author: components["schemas"]["TripReviewAuthor"];
            stars: number;
            text: string;
            text_hidden: boolean;
            created_at: string;
            updated_at: string;
            discussion: components["schemas"]["TripReviewDiscussion"];
        };
        TripReviewAuthor: {
            id: components["schemas"]["Uuid"];
            display_name: string;
            avatar?: components["schemas"]["ProfileAvatar"];
        };
        TripReviewDiscussion: {
            reply_count: number;
            useful_count: number;
            marked_useful: boolean;
            can_reply: boolean;
            can_mark_useful: boolean;
        };
        TripReviewReplyInput: {
            text: string;
            client_request_id: components["schemas"]["Uuid"];
        };
        TripReviewReply: {
            id: components["schemas"]["Uuid"];
            author: components["schemas"]["TripReviewAuthor"];
            role: "organizer" | "author";
            text: string;
            created_at: string;
        };
        TripReviewRepliesPage: {
            items: components["schemas"]["TripReviewReply"][];
            next_cursor: string | null;
            viewer_id: components["schemas"]["NullableUuid"];
            reply_count: number;
            can_reply: boolean;
            text_visible: boolean;
            visibility_revision: string;
        };
        TripReviewUsefulInput: {
            useful: boolean;
        };
        TripReviewUseful: {
            useful_count: number;
            marked_useful: boolean;
        };
        TripReviewRating: {
            average: number | null;
            count: number;
        };
        TripReviewsPage: {
            viewer_id: components["schemas"]["Uuid"] | null;
            can_review: boolean;
            rating: components["schemas"]["TripReviewRating"];
            own: components["schemas"]["TripReview"] | null;
            items: components["schemas"]["TripReview"][];
            next_cursor: string | null;
        };
        TripReviewSaved: {
            review: components["schemas"]["TripReview"];
            rating: components["schemas"]["TripReviewRating"];
        };
        TripCompletion: {
            viewer_id: components["schemas"]["Uuid"];
            state: "unavailable" | "ready" | "confirmed";
        };
        AdminTripCompletionConfirmed: {
            completion_id: components["schemas"]["Uuid"];
            fact_version: 1;
            status: "confirmed";
        };
        AdminTripCompletionRevoked: {
            completion_id: components["schemas"]["Uuid"];
            fact_version: 2;
            status: "revoked";
        };
        AdminTripCompletionRevokeRequest: {
            expected_fact_version: number;
            reason_code: "incorrect_confirmation" | "invalid_eligibility";
        };
        FeedAudience: "friends" | "world";
        FeedEntryKind: "post" | "trip" | "progress";
        FeedPage: {
            viewer_id: components["schemas"]["Uuid"];
            items: components["schemas"]["FeedPublication"][];
            next_cursor: string | null;
        };
        FeedPublication: components["schemas"]["FeedTripPublication"] | components["schemas"]["FeedPost"] | components["schemas"]["FeedProgress"];
        FeedTripPublication: components["schemas"]["FeedEntry"] & {
            kind: "trip";
            audience?: "world";
            trip: components["schemas"]["FeedTrip"];
        };
        FeedPost: components["schemas"]["FeedEntry"] & {
            kind: "post";
            audience?: components["schemas"]["FeedAudience"];
        };
        FeedProgress: components["schemas"]["FeedEntry"] & {
            kind: "progress";
            progress: {
                achievement: "first_trip" | "on_the_road_1" | "on_the_road_2" | "on_the_road_3" | "on_the_road_4" | null;
                level: "seeker" | "traveler" | "seasoned" | "pro" | "expert" | null;
                completed: number;
            } | {
                group: "friends";
                achievement: "first_friend" | "sociable" | "life_of_the_party";
                threshold: 1 | 20 | 50;
            } | {
                group: "cartography";
                achievement: "cartographer_1" | "cartographer_2" | "cartographer_3" | "cartographer_4";
                threshold: 1 | 10 | 50 | 100;
            } | {
                group: "organizing";
                achievement: "guide_1" | "guide_2" | "guide_3" | "guide_4";
                threshold: 1 | 5 | 20 | 50;
            };
        };
        FeedEntry: {
            id: components["schemas"]["Uuid"];
            published_at: string;
            organizer: components["schemas"]["PublicOrganizer"];
            audience: "friends" | "world" | "private";
            text: string;
            photos: components["schemas"]["FeedPhoto"][];
            metrics: components["schemas"]["FeedMetrics"];
        };
        FeedTrip: {
            trip_id: components["schemas"]["Uuid"];
            publication_id: components["schemas"]["Uuid"];
            title: string;
            start_date: components["schemas"]["TripCalendarDate"];
            end_date: components["schemas"]["TripCalendarDate"];
            difficulty: components["schemas"]["TripDifficulty"];
            trip_type: "foot" | "bicycle" | "car" | "combined" | null;
            confirmed_participants: number;
            cover_id: components["schemas"]["NullableUuid"];
            completed: boolean;
        };
        FeedMetrics: {
            views: number;
            likes: number;
            comments: number;
            liked: boolean;
        };
        FeedPhoto: {
            id: components["schemas"]["Uuid"];
            url: string;
            focus_x: number;
            focus_y: number;
        };
        FeedPhotoInput: {
            media_id: components["schemas"]["Uuid"];
            focus_x?: number;
            focus_y?: number;
        };
        FeedPostInput: {
            text: string;
            audience: components["schemas"]["FeedAudience"];
            photos: components["schemas"]["FeedPhotoInput"][];
        };
        FeedMediaInput: {
            content_type: "image/jpeg" | "image/png" | "image/webp";
            data_base64: string;
        };
        FeedMediaReceipt: {
            id: components["schemas"]["Uuid"];
            url: string;
        };
        FeedStoryInput: {
            audience: components["schemas"]["FeedAudience"];
            caption: string;
            media_ids: components["schemas"]["Uuid"][];
        };
        FeedStoryFrame: {
            id: components["schemas"]["Uuid"];
            media: components["schemas"]["FeedMediaReceipt"];
            caption: string;
            published_at: string;
            expires_at: string;
            seen: boolean;
        };
        FeedStoryBatch: {
            items: components["schemas"]["FeedStoryFrame"][];
        };
        FeedStoriesPage: {
            viewer_id: components["schemas"]["Uuid"];
            items: {
                organizer: components["schemas"]["PublicOrganizer"];
                frames: components["schemas"]["FeedStoryFrame"][];
            }[];
        };
        FeedCommentInput: {
            text: string;
            parent_id?: components["schemas"]["Uuid"];
        };
        FeedCommentEdit: {
            text: string;
        };
        FeedComment: {
            id: components["schemas"]["Uuid"];
            parent_id: components["schemas"]["NullableUuid"];
            reply_to_id: components["schemas"]["NullableUuid"];
            reply_to_author?: components["schemas"]["PublicOrganizer"];
            text: string;
            created_at: string;
            author: components["schemas"]["PublicOrganizer"];
            likes: number;
            liked: boolean;
        };
        FeedCommentPage: {
            items: components["schemas"]["FeedComment"][];
            next_cursor: string | null;
        };
        FeedCommentReaction: {
            likes: number;
            liked: boolean;
        };
        FeedReportInput: {
            reason?: string;
        };
        FeedCommentReportInput: {
            reason: string;
        };
        AdminFeedCommentReportAction: "hide" | "reject" | "close";
        AdminFeedCommentReportDecisionInput: {
            action: components["schemas"]["AdminFeedCommentReportAction"];
            basis: string;
        };
        AdminFeedCommentReportDecision: {
            action: components["schemas"]["AdminFeedCommentReportAction"];
            basis: string;
            decided_at: string;
            decided_by: components["schemas"]["Uuid"];
        };
        AdminFeedCommentReportSummary: {
            id: components["schemas"]["Uuid"];
            entry_kind: components["schemas"]["FeedEntryKind"];
            entry_id: components["schemas"]["Uuid"];
            comment_id: components["schemas"]["Uuid"];
            author_name: string | null;
            entry_title: string | null;
            reported_at: string;
            comment_state: "visible" | "edited" | "unavailable" | "hidden";
            decision: components["schemas"]["AdminFeedCommentReportDecision"] | null;
        };
        AdminFeedCommentReportDetail: components["schemas"]["AdminFeedCommentReportSummary"] & {
            reason: string;
            comment_text: string;
            entry_context: string | null;
        };
        AdminFeedCommentReportPage: {
            items: components["schemas"]["AdminFeedCommentReportSummary"][];
            next_cursor: string | null;
            counts: {
                pending: number;
                resolved: number;
            };
        };
        PoiAuthorSubscriptionStatus: {
            subscribed: boolean;
        };
        PoiAuthorSubscriptionPage: {
            items: {
                author_id: components["schemas"]["Uuid"];
                author: components["schemas"]["PublicOrganizer"] | null;
            }[];
            next_cursor: string | null;
        };
        PoiCollection: {
            collection_id: components["schemas"]["Uuid"];
            name: string;
        };
        PoiCollectionName: {
            name: string;
        };
        PoiCollectionPage: {
            items: components["schemas"]["PoiCollection"][];
            next_cursor: string | null;
        };
        PoiCollectionPlacesPage: {
            collection: components["schemas"]["PoiCollection"];
            items: components["schemas"]["Poi"][];
            next_cursor: string | null;
        };
        PoiSaveRemovalConfirmation: string;
        PoiSaveUpdate: {
            saved: true;
        } | {
            saved: false;
            removal_confirmation?: components["schemas"]["PoiSaveRemovalConfirmation"];
        };
        PoiSaveStatus: {
            saved: boolean;
        };
        PoiRating: {
            position_revision_id: components["schemas"]["Uuid"];
            public_epoch: components["schemas"]["Uuid"] | null;
            summary: components["schemas"]["PoiRatingSummary"] | null;
            my_rating: components["schemas"]["OwnPoiRating"] | null;
            can_rate: boolean;
        };
        PoiRatingSummary: {
            average: number | null;
            count: number;
        };
        OwnPoiRating: {
            score: components["schemas"]["PoiRatingScore"];
            visibility: "public" | "private";
            revision_id: components["schemas"]["Uuid"];
        };
        PoiRatingScore: number;
        PoiRatingExpectedRevision: components["schemas"]["Uuid"] | null;
        PutPublicPoiRating: {
            score: components["schemas"]["PoiRatingScore"];
            position_revision_id: components["schemas"]["Uuid"];
            public_epoch: components["schemas"]["Uuid"];
            expected_rating_revision_id: components["schemas"]["PoiRatingExpectedRevision"];
        };
        PutTripPoiRating: {
            score: components["schemas"]["PoiRatingScore"];
            position_revision_id: components["schemas"]["Uuid"];
            expected_rating_revision_id: components["schemas"]["PoiRatingExpectedRevision"];
        };
        PoiSaveCount: {
            saved_count_floor: 10 | 25 | 50 | 100 | 250 | 500 | 1000 | null;
        };
        OwnPoiViewCounts: {
            items: {
                poi_id: components["schemas"]["Uuid"];
                views: number | null;
            }[];
        };
        OwnPoiStatistics: {
            poi_id: components["schemas"]["Uuid"];
            views: number | null;
            likes: number | null;
            comments: number | null;
            saves: number | null;
            trip_use_count_floor: 10 | 25 | 50 | 100 | 250 | 500 | 1000 | null;
        };
        PoiTripUseCount: {
            trip_use_count_floor: 10 | 25 | 50 | 100 | 250 | 500 | 1000 | null;
        };
        PoiDiscussionMetrics: {
            likes: number;
            comments: number;
            liked: boolean;
        };
        PoiDiscussionComment: {
            id: components["schemas"]["Uuid"];
            text: string;
            author: components["schemas"]["PublicOrganizer"];
            created_at: string;
            edited_at: string | null;
            can_edit: boolean;
            can_report: boolean;
        };
        PoiDiscussionPage: {
            items: components["schemas"]["PoiDiscussionComment"][];
            next_cursor: string | null;
            metrics: components["schemas"]["PoiDiscussionMetrics"];
            position_revision_id: components["schemas"]["Uuid"];
        };
        PoiCommentReportReceipt: {
            report_id: components["schemas"]["Uuid"];
        };
        AdminPoiCommentReportSummary: {
            id: components["schemas"]["Uuid"];
            entry_kind: "poi";
            entry_id: components["schemas"]["Uuid"];
            comment_id: components["schemas"]["Uuid"];
            author_name: string | null;
            entry_title: string | null;
            reported_at: string;
            comment_state: "visible" | "edited" | "unavailable" | "hidden";
            decision: components["schemas"]["AdminFeedCommentReportDecision"] | null;
        };
        AdminPoiCommentReportDetail: components["schemas"]["AdminPoiCommentReportSummary"] & {
            reason: string;
            comment_text: string;
            entry_context: string | null;
        };
        AdminPoiCommentReportPage: {
            items: components["schemas"]["AdminPoiCommentReportSummary"][];
            next_cursor: string | null;
            counts: {
                pending: number;
                resolved: number;
            };
        };
        AdminFeedEntryReportSummary: {
            id: components["schemas"]["Uuid"];
            entry_kind: components["schemas"]["FeedEntryKind"];
            entry_id: components["schemas"]["Uuid"];
            author_name: string | null;
            entry_title: string | null;
            reported_at: string;
            entry_state: "visible" | "edited" | "unavailable" | "hidden";
            decision: components["schemas"]["AdminFeedCommentReportDecision"] | null;
        };
        AdminFeedEntryReportDetail: components["schemas"]["AdminFeedEntryReportSummary"] & {
            reason: string;
            snapshot: {
                text: string | null;
                caption: string | null;
            } | null;
            current_text: string | null;
            photos: {
                id: components["schemas"]["Uuid"];
                url: string;
            }[];
        };
        AdminFeedEntryReportPage: {
            items: components["schemas"]["AdminFeedEntryReportSummary"][];
            next_cursor: string | null;
            counts: {
                pending: number;
                resolved: number;
            };
        };
        TripReviewReportInput: {
            reason: string;
        };
        AdminTripReviewReportDecisionInput: {
            action: components["schemas"]["AdminFeedCommentReportAction"];
            basis: string;
            review_version?: string;
        };
        AdminTripReviewReportSummary: {
            id: components["schemas"]["Uuid"];
            trip_id: components["schemas"]["Uuid"];
            review_id: components["schemas"]["Uuid"];
            reply_id: components["schemas"]["NullableUuid"];
            author_name: string | null;
            trip_title: string | null;
            reported_at: string;
            review_state: "visible" | "edited" | "unavailable" | "hidden";
            decision: components["schemas"]["AdminFeedCommentReportDecision"] | null;
        };
        AdminTripReviewReportDetail: components["schemas"]["AdminTripReviewReportSummary"] & {
            reason: string;
            snapshot_text: string;
            current_text: string | null;
            review_version: string | null;
        };
        AdminTripReviewReportPage: {
            items: components["schemas"]["AdminTripReviewReportSummary"][];
            next_cursor: string | null;
            counts: {
                pending: number;
                resolved: number;
            };
        };
        FeedPeoplePage: {
            viewer_id: components["schemas"]["Uuid"];
            next_cursor: string | null;
            items: {
                user: components["schemas"]["PublicOrganizer"];
                rating: components["schemas"]["OrganizerRating"];
                state: "none" | "friends" | "incoming" | "sent";
                presence?: "online" | "offline";
            }[];
        };
        AccountTripPage: {
            viewer_id: components["schemas"]["Uuid"];
            items: components["schemas"]["AccountTripCard"][];
            next_cursor: string | null;
        };
        AccountTripCard: {
            route_count: number;
            total_distance_m: number | null;
            trip_id: components["schemas"]["Uuid"];
            publication_id: string | null;
            cover_id: string | null;
            organizer: components["schemas"]["PublicOrganizer"] | null;
            title: string;
            description: string;
            start_date: components["schemas"]["TripCalendarDate"];
            end_date: components["schemas"]["TripCalendarDate"];
            day_count: number;
            difficulty: components["schemas"]["TripDifficulty"];
            free_capacity: components["schemas"]["TripCapacity"];
            confirmed_participants: number;
            lifecycle: "planned" | "in_progress" | "completed" | "cancelled";
            trip_type: "foot" | "bicycle" | "car" | "combined" | null;
            archived: boolean;
            is_owner: boolean;
            starting_soon: boolean;
            pending_count: number;
            participation_status: "pending" | "joined" | null;
            saved: boolean;
        };
        CheckoutOffer: {
            publication_id: components["schemas"]["Uuid"];
            offer_revision_id: components["schemas"]["Uuid"];
            price_minor: number;
            currency: "RUB" | "EUR" | "USD";
            sales_from: string;
            sales_until: string;
            available_seats: number;
            sales_state: "open" | "not_started" | "closed" | "sold_out";
        };
        CreateCheckoutOrder: {
            publication_id: components["schemas"]["Uuid"];
            offer_revision_id: components["schemas"]["Uuid"];
            quantity: 1;
        };
        CheckoutOrder: {
            id: components["schemas"]["Uuid"];
            reservation_id: components["schemas"]["Uuid"];
            trip_id: components["schemas"]["Uuid"];
            publication_id: components["schemas"]["Uuid"];
            offer_revision_id: components["schemas"]["Uuid"];
            quantity: 1;
            amount_minor: number;
            currency: "RUB" | "EUR" | "USD";
            status: "awaiting_payment" | "expired" | "cancelled" | "paid" | "needs_reconciliation";
            expires_at: string;
        };
        CheckoutStatus: {
            viewer_id: components["schemas"]["Uuid"];
            order: components["schemas"]["CheckoutOrder"];
            participation: "none" | "pending" | "confirmed" | "needs_reconciliation";
            participant_id?: components["schemas"]["Uuid"];
            can_pay: boolean;
            can_cancel: boolean;
        };
        OrganizationCard: {
            id: components["schemas"]["Uuid"];
            name: string;
        };
        OrganizationAchievementGrade: {
            code: string;
            group: "departures" | "participants";
            threshold: number;
        };
        OrganizationAchievementGrant: {
            id: components["schemas"]["Uuid"];
            code: string;
            group: "departures" | "participants";
            threshold: number;
        };
        OrganizationPublicProfile: {
            id: components["schemas"]["Uuid"];
            name: string;
            verified_partner: boolean;
            achievements: components["schemas"]["OrganizationAchievementGrade"][] | null;
        };
        OrganizationAchievementProgress: {
            viewer_id: components["schemas"]["Uuid"];
            organization: components["schemas"]["OrganizationCard"];
            counts: {
                departures: number;
                participants: number;
            };
            achievements: components["schemas"]["OrganizationAchievementGrant"][];
            next: {
                departures: components["schemas"]["OrganizationAchievementGrade"] | null;
                participants: components["schemas"]["OrganizationAchievementGrade"] | null;
            };
        };
        PublicTripSummary: {
            route_count: number;
            total_distance_m: number;
            cover_id?: components["schemas"]["NullableUuid"];
            organizer: components["schemas"]["PublicOrganizer"] | null;
            distance_m?: number;
            organization?: components["schemas"]["OrganizationCard"];
            trip_id: components["schemas"]["Uuid"];
            paid_offer?: components["schemas"]["CheckoutOffer"];
            publication_id: components["schemas"]["Uuid"];
            admission_mode: components["schemas"]["TripAdmissionMode"];
            title: string;
            start_date: components["schemas"]["TripCalendarDate"];
            end_date: components["schemas"]["TripCalendarDate"];
            difficulty: components["schemas"]["TripDifficulty"];
            free_capacity: components["schemas"]["TripCapacity"];
            trip_type: "foot" | "bicycle" | "car" | "combined" | null;
            day_count: number;
            confirmed_participants: number;
            applications_open: boolean;
            lifecycle: "planned" | "in_progress" | "completed" | "cancelled";
            description: string;
            start: components["schemas"]["LonLat"];
        };
        PublicTripFields: {
            route_count: number;
            total_distance_m: number;
            cover_id?: components["schemas"]["NullableUuid"];
            equipment?: components["schemas"]["TripEquipment"];
            organization?: components["schemas"]["OrganizationCard"];
            organizer: components["schemas"]["PublicOrganizer"] | null;
            trip_id: components["schemas"]["Uuid"];
            paid_offer?: components["schemas"]["CheckoutOffer"];
            publication_id: components["schemas"]["Uuid"];
            admission_mode: components["schemas"]["TripAdmissionMode"];
            title: string;
            start_date: components["schemas"]["TripCalendarDate"];
            end_date: components["schemas"]["TripCalendarDate"];
            meeting?: components["schemas"]["TripMeeting"];
            difficulty: components["schemas"]["TripDifficulty"];
            free_capacity: components["schemas"]["TripCapacity"];
            trip_type: "foot" | "bicycle" | "car" | "combined" | null;
            day_count: number;
            confirmed_participants: number;
            applications_open: boolean;
            lifecycle: "planned" | "in_progress" | "completed" | "cancelled";
            description: string;
            start: components["schemas"]["LonLat"];
            pois: components["schemas"]["PublicPoi"][];
        };
        PublicTrip: components["schemas"]["PublicTripFields"] & {
            organization_id?: components["schemas"]["Uuid"];
            days: components["schemas"]["PublicDay"][];
        };
        PublicTripRouteOverview: components["schemas"]["PublicTripFields"] & {
            organization_id?: components["schemas"]["Uuid"];
            days: components["schemas"]["PublicRouteOverviewDay"][];
        };
        PublicTripRouteView: {
            mode: "complete";
            trip: components["schemas"]["PublicTrip"];
        } | {
            mode: "viewport";
            trip: components["schemas"]["PublicTripRouteOverview"];
        };
        PublicRouteBounds: [
            number,
            number,
            number,
            number
        ];
        PublicRouteOverviewDay: {
            position: number;
            local_date: components["schemas"]["TripCalendarDate"];
            description: components["schemas"]["TripText"];
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
            bounds: components["schemas"]["PublicRouteBounds"];
            start: components["schemas"]["Position"];
            finish: components["schemas"]["Position"];
            overview: components["schemas"]["LineString"][];
        };
        PublicRouteReadContext: {
            publication_id: components["schemas"]["Uuid"];
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
        };
        PublicRoutePoint: {
            point_id: components["schemas"]["Uuid"];
            position: components["schemas"]["Position"];
            name: string | null;
        };
        PublicRouteSchemeTrack: {
            track_id: components["schemas"]["Uuid"];
            start_point_id: components["schemas"]["Uuid"];
            end_point_id: components["schemas"]["Uuid"];
            name: string | null;
            distance_m: number;
            transport_mode: components["schemas"]["GeoTransportMode"];
            bounds: components["schemas"]["PublicRouteBounds"];
        };
        PublicRouteTrackGeometry: {
            track_id: components["schemas"]["Uuid"];
            geometry: components["schemas"]["LineString"];
            transport_mode: components["schemas"]["GeoTransportMode"];
            distance_m: number;
        };
        PublicRouteTrackFragment: components["schemas"]["PublicRouteTrackGeometry"] & {
            part: number;
        };
        PublicTripRouteScheme: components["schemas"]["PublicRouteReadContext"] & {
            points: components["schemas"]["PublicRoutePoint"][];
            tracks: components["schemas"]["PublicRouteSchemeTrack"][];
        };
        PublicTripRouteGeometry: components["schemas"]["PublicRouteReadContext"] & {
            coverage: components["schemas"]["PublicRouteBounds"];
            points: components["schemas"]["PublicRoutePoint"][];
            tracks: components["schemas"]["PublicRouteTrackFragment"][];
            next_cursor: string | null;
        };
        PublicTripRouteTrack: components["schemas"]["PublicRouteReadContext"] & components["schemas"]["PublicRouteTrackGeometry"];
        PublicDay: {
            legs: {
                name: string | null;
                start_name: string | null;
                end_name: string | null;
                distance_m: number;
                transport_mode: components["schemas"]["GeoTransportMode"];
            }[];
            local_date: components["schemas"]["TripCalendarDate"];
            description: components["schemas"]["TripText"];
            position: number;
            lines: components["schemas"]["LineString"][];
        };
        CatalogFilterOption: {
            value: string;
            label: string;
        };
        CatalogFilterOptions: {
            regions: components["schemas"]["CatalogFilterOption"][];
            difficulties: components["schemas"]["CatalogFilterOption"][];
        };
        PublicTripPage: {
            items: components["schemas"]["PublicTripSummary"][];
            next_cursor: string | null;
        };
        PublicPoi: {
            poi_id: components["schemas"]["Uuid"];
            name: string;
            position: components["schemas"]["LonLat"];
        };
        Poi: {
            poi_id: components["schemas"]["Uuid"];
            author_user_id?: components["schemas"]["Uuid"];
            primary_poi_id?: components["schemas"]["Uuid"];
            category_id: components["schemas"]["Uuid"];
            name: string;
            description?: string;
            position: components["schemas"]["LonLat"];
            report_revision_id?: components["schemas"]["Uuid"];
            poi_revision_id?: components["schemas"]["Uuid"];
            visibility?: "global" | "private" | "trip";
            moderation_status?: "pending" | "approved" | "rejected";
            scope_trip_id?: components["schemas"]["Uuid"];
            media: components["schemas"]["PoiMedia"][];
        };
        PoiMedia: {
            media_id: components["schemas"]["Uuid"];
            href: string;
        };
        PoiPage: {
            items: components["schemas"]["Poi"][];
            next_cursor: string | null;
        };
        PoiAuthorShowcaseItem: {
            poi_id: components["schemas"]["Uuid"];
            author_user_id: components["schemas"]["Uuid"];
            category_id: components["schemas"]["Uuid"];
            category_label: string;
            name: string;
            description?: string;
            position: components["schemas"]["LonLat"];
            media: components["schemas"]["PoiMedia"][];
            cover?: components["schemas"]["PoiMedia"];
        };
        PoiAuthorShowcasePage: {
            items: components["schemas"]["PoiAuthorShowcaseItem"][];
            next_cursor: string | null;
            total: number;
        };
        PoiReplacementPair: {
            source_poi_id: components["schemas"]["Uuid"];
            target_poi_id: components["schemas"]["Uuid"];
        };
        PoiReplacementConfirmation: {
            source_poi_id: components["schemas"]["Uuid"];
            target_poi_id: components["schemas"]["Uuid"];
            preview_token: string;
        };
        PoiReplacementPreview: {
            source: components["schemas"]["PoiSearchHit"];
            target: components["schemas"]["PoiSearchHit"];
            replaces_marker: boolean;
            days: components["schemas"]["PoiReplacementDay"][];
            preview_token?: string;
        };
        PoiReplacementDay: {
            route_id: components["schemas"]["Uuid"];
            route_revision_id: components["schemas"]["Uuid"];
            points: {
                point_id: components["schemas"]["Uuid"];
                name?: string;
            }[];
            tracks: {
                track_id: components["schemas"]["Uuid"];
                before: components["schemas"]["LineString"];
                after: components["schemas"]["LineString"];
            }[];
            publication_restricted: boolean;
            issue?: components["schemas"]["RouteConnectionProblemDetails"];
            issue_points?: {
                point_id: components["schemas"]["Uuid"];
                name?: string;
                number: number;
            }[];
        };
        PoiReplacementResult: {
            operation_id: components["schemas"]["Uuid"];
            poi_id: components["schemas"]["Uuid"];
            replaced_stops: number;
            routes: {
                route_id: components["schemas"]["Uuid"];
                route_revision_id: components["schemas"]["Uuid"];
            }[];
        };
        TripPlaceSearch: {
            items: (components["schemas"]["TripPlaceSearchPoiHit"] | components["schemas"]["TripPlaceSearchExternalHit"])[];
            external_status: "ready" | "partial" | "unavailable";
        };
        TripPlaceSearchPoiHit: {
            kind: "poi";
            name: string;
            place_type: "other";
            category_label: string;
            position: components["schemas"]["LonLat"];
            address?: string;
            region?: string;
            poi_id: components["schemas"]["Uuid"];
            in_trip: boolean;
        };
        TripPlaceSearchExternalHit: {
            kind: "external";
            name: string;
            place_type: "address" | "street" | "settlement" | "natural" | "business" | "transport" | "other";
            category_label: string;
            position: components["schemas"]["LonLat"];
            address?: string;
            region?: string;
            source: "osm";
            osm_ref: {
                object_type: "node" | "way" | "relation";
                object_id: string;
            };
            result_key: string;
            house_number?: string;
        };
        TripPlaceSearchPoi: {
            poi_id: components["schemas"]["Uuid"];
            position: components["schemas"]["LonLat"];
            in_trip: boolean;
        };
        PoiSearchHit: {
            poi: components["schemas"]["Poi"];
            category_label: string;
            distance_m?: number;
            in_trip: boolean;
        };
        PoiPublication: {
            poi_id: components["schemas"]["Uuid"];
            workflow_revision_id: components["schemas"]["Uuid"] | null;
            state: "draft" | "pending" | "rejected" | "published";
            draft: {
                category_id: components["schemas"]["Uuid"];
                name: string;
                description: string | null;
                position: components["schemas"]["LonLat"];
                media: components["schemas"]["PoiMedia"][];
            };
            has_publication: boolean;
            public_media_ids?: components["schemas"]["Uuid"][];
            reason: string | null;
            duplicate_reason?: string | null;
            unattached_media?: components["schemas"]["PoiMedia"][];
            moderation_feedback?: components["schemas"]["PoiReportAuthorFeedback"][];
            report_corrections?: {
                case_id: components["schemas"]["Uuid"];
                case_revision_id: components["schemas"]["Uuid"];
                reason: components["schemas"]["PoiReportReason"];
                target: components["schemas"]["PoiReportTarget"];
            }[];
            updated_at: string;
        };
        PoiPublicationPage: {
            items: components["schemas"]["PoiPublication"][];
            next_cursor: string | null;
        };
        PoiPublicationRevision: {
            workflow_revision_id: components["schemas"]["Uuid"];
        };
        PoiPublicationPhotoRevision: {
            workflow_revision_id: components["schemas"]["Uuid"] | null;
        };
        SavePoiPublication: {
            workflow_revision_id: components["schemas"]["Uuid"] | null;
            category_id: components["schemas"]["Uuid"];
            name: string;
            description: string | null;
            position: components["schemas"]["LonLat"];
            media_ids?: components["schemas"]["Uuid"][];
        };
        SubmitPoiPublication: {
            workflow_revision_id: components["schemas"]["Uuid"];
            duplicate_confirmation?: {
                review_token: string;
                reason?: string;
            };
        };
        DecidePoiPublication: {
            workflow_revision_id: components["schemas"]["Uuid"];
            decision: "approved" | "rejected";
            reason?: string;
            resolve_report_cases?: {
                case_id: components["schemas"]["Uuid"];
                case_revision_id: components["schemas"]["Uuid"];
            }[];
        };
        PoiPublicationDuplicateCheck: {
            items: components["schemas"]["PoiDuplicateHit"][];
            review_token: string;
        };
        PoiPublicationPhotoUpload: {
            content_type: "image/jpeg" | "image/png" | "image/webp";
            data_base64: string;
        };
        PoiDuplicateHit: {
            poi: components["schemas"]["Poi"];
            category_label: string;
            distance_m: number;
            in_trip: boolean;
            kind: "likely" | "similar";
        };
        CreatePoiDuplicateReport: {
            poi_ids: components["schemas"]["Uuid"][];
            reason: components["schemas"]["PoiDuplicateReason"];
        };
        PoiReportReason: "inaccurate_details" | "wrong_position" | "closed_or_missing" | "content_violation" | "privacy_disclosure" | "other";
        PoiReportText: string;
        PoiReportPhotoTarget: {
            kind: "photo";
            media_id: components["schemas"]["Uuid"];
        };
        PoiReportTarget: {
            kind: "name" | "category" | "description" | "position" | "place";
        } | components["schemas"]["PoiReportPhotoTarget"];
        CreatePoiReport: {
            report_revision_id: components["schemas"]["Uuid"];
            reason: "inaccurate_details";
            target: {
                kind: "name" | "category" | "description";
            };
            details?: components["schemas"]["PoiReportText"];
        } | {
            report_revision_id: components["schemas"]["Uuid"];
            reason: "wrong_position";
            target: {
                kind: "position";
            };
            details?: components["schemas"]["PoiReportText"];
        } | {
            report_revision_id: components["schemas"]["Uuid"];
            reason: "closed_or_missing";
            target: {
                kind: "place";
            };
            details: components["schemas"]["PoiReportText"];
        } | {
            report_revision_id: components["schemas"]["Uuid"];
            reason: "content_violation";
            target: {
                kind: "name" | "description";
            } | components["schemas"]["PoiReportPhotoTarget"];
            details?: components["schemas"]["PoiReportText"];
        } | {
            report_revision_id: components["schemas"]["Uuid"];
            reason: "privacy_disclosure";
            target: {
                kind: "name" | "description" | "position";
            } | components["schemas"]["PoiReportPhotoTarget"];
            details?: components["schemas"]["PoiReportText"];
        } | {
            report_revision_id: components["schemas"]["Uuid"];
            reason: "other";
            target: components["schemas"]["PoiReportTarget"];
            details: components["schemas"]["PoiReportText"];
        };
        PoiReportReceipt: {
            report_id: components["schemas"]["Uuid"];
            status_href: string;
            created_at: string;
        };
        PoiReportState: "under_review" | "correction_requested" | "resolved" | "rejected" | "closed_without_action";
        PoiReportOutcome: "corrected" | "photo_hidden" | "publication_withdrawn" | "not_confirmed" | "already_corrected" | "subject_unavailable";
        PoiReportStatus: {
            report_id: components["schemas"]["Uuid"];
            state: components["schemas"]["PoiReportState"];
            outcome: components["schemas"]["PoiReportOutcome"] | null;
            created_at: string;
            updated_at: string;
            closed_at: string | null;
            poi_href?: string;
        };
        PoiReportCasePage: {
            items: {
                case_id: components["schemas"]["Uuid"];
                reason: components["schemas"]["PoiReportReason"];
                state: components["schemas"]["PoiReportState"];
                priority: boolean;
                updated_at: string;
            }[];
            next_cursor: string | null;
        };
        PoiReportAction: "reject" | "close_without_action" | "request_correction" | "hide_photo" | "withdraw_publication";
        PoiReportCaseDetail: {
            case_id: components["schemas"]["Uuid"];
            case_revision_id: components["schemas"]["Uuid"];
            reason: components["schemas"]["PoiReportReason"];
            state: components["schemas"]["PoiReportState"];
            priority: boolean;
            updated_at: string;
            closed_at: string | null;
            report_revision_id: components["schemas"]["Uuid"] | null;
            available_actions: components["schemas"]["PoiReportAction"][];
            materials: components["schemas"]["PoiReportCaseMaterials"] | null;
        } & (unknown & unknown);
        PoiReportCaseMaterials: {
            poi_id?: components["schemas"]["Uuid"];
            reviewed_report_revision_id: components["schemas"]["Uuid"];
            target: components["schemas"]["PoiReportTarget"];
            reviewed_fragment?: {
                kind: "name" | "description";
                excerpt: components["schemas"]["PoiReportText"];
            } | {
                kind: "category";
                category_id: components["schemas"]["Uuid"];
            };
            current_card?: {
                poi_id: components["schemas"]["Uuid"];
                category_id: components["schemas"]["Uuid"];
                name: string;
                description?: string;
                position: components["schemas"]["LonLat"];
                media: components["schemas"]["PoiMedia"][];
            };
            reports: {
                report_id: components["schemas"]["Uuid"];
                reporter_user_id: components["schemas"]["Uuid"];
                details?: components["schemas"]["PoiReportText"];
                created_at: string;
            }[];
            next_reports_cursor: string | null;
            photos: {
                media_id: components["schemas"]["Uuid"];
                variants: ("redacted" | "original")[];
                original_requires_basis: boolean;
            }[];
        };
        DecidePoiReportCase: {
            action: "reject";
            case_revision_id: components["schemas"]["Uuid"];
            report_revision_id: components["schemas"]["Uuid"];
            basis: components["schemas"]["PoiReportText"];
        } | {
            action: "close_without_action";
            case_revision_id: components["schemas"]["Uuid"];
            report_revision_id: components["schemas"]["Uuid"] | null;
            basis: components["schemas"]["PoiReportText"];
        } | {
            action: "request_correction";
            case_revision_id: components["schemas"]["Uuid"];
            report_revision_id: components["schemas"]["Uuid"];
            basis: components["schemas"]["PoiReportText"];
            author_reason: components["schemas"]["PoiReportReason"];
            correction_target: components["schemas"]["PoiReportTarget"];
        } | {
            action: "hide_photo";
            case_revision_id: components["schemas"]["Uuid"];
            report_revision_id: components["schemas"]["Uuid"];
            basis: components["schemas"]["PoiReportText"];
            author_reason: components["schemas"]["PoiReportReason"];
            media_id: components["schemas"]["Uuid"];
        } | {
            action: "withdraw_publication";
            case_revision_id: components["schemas"]["Uuid"];
            report_revision_id: components["schemas"]["Uuid"];
            basis: components["schemas"]["PoiReportText"];
            author_reason: components["schemas"]["PoiReportReason"];
        };
        PoiReportDecisionReceipt: {
            decision_id: components["schemas"]["Uuid"];
            case_id: components["schemas"]["Uuid"];
            case_revision_id: components["schemas"]["Uuid"];
            action: components["schemas"]["PoiReportAction"];
            state: components["schemas"]["PoiReportState"];
            outcome: components["schemas"]["PoiReportOutcome"] | null;
            decided_at: string;
        };
        PoiReportAuthorFeedback: {
            decision_id: components["schemas"]["Uuid"];
            action: "request_correction" | "hide_photo" | "withdraw_publication";
            reason: components["schemas"]["PoiReportReason"];
            target: components["schemas"]["PoiReportTarget"];
            photo_number?: number;
            next_step: "edit_and_submit" | "review_remaining_photos" | "submit_for_review";
            decided_at: string;
        };
        ViewPoiReportEvidencePhoto: {
            case_revision_id: components["schemas"]["Uuid"];
            variant: "redacted";
        } | {
            case_revision_id: components["schemas"]["Uuid"];
            variant: "original";
            basis?: components["schemas"]["PoiReportText"];
        };
        PoiReportConflictProblem: {
            type: string;
            title: string;
            status: 409;
            code: "POI_REVISION_CONFLICT" | "POI_REPORT_CASE_CONFLICT" | "IDEMPOTENCY_KEY_REUSED";
            request_id: components["schemas"]["Uuid"];
        };
        PoiDuplicateReason: string;
        PoiDuplicateReportReceipt: {
            report_id: components["schemas"]["Uuid"];
        };
        PoiDuplicateReportStatus: {
            report_id: components["schemas"]["Uuid"];
            state: "pending" | "rejected" | "confirmed" | "needs_review" | "withdrawn" | "unavailable";
        };
        PoiDuplicateCaseState: "pending" | "rejected" | "confirmed" | "needs_review" | "withdrawn";
        PoiDuplicateCasePage: {
            items: {
                case_id: components["schemas"]["Uuid"];
                state: components["schemas"]["PoiDuplicateCaseState"];
                updated_at: string;
            }[];
            next_cursor: string | null;
        };
        PoiDuplicateCaseDetail: {
            case_id: components["schemas"]["Uuid"];
            case_revision_id: components["schemas"]["Uuid"];
            state: components["schemas"]["PoiDuplicateCaseState"];
            pois: {
                poi_id: components["schemas"]["Uuid"];
                poi_revision_id: components["schemas"]["Uuid"];
                name: string;
                category_id: components["schemas"]["Uuid"];
                position: components["schemas"]["LonLat"];
            }[];
            current_decision: {
                decision_id: components["schemas"]["Uuid"];
                duplicate_poi_id?: components["schemas"]["Uuid"];
                primary_poi_id?: components["schemas"]["Uuid"];
            } | null;
            reports?: {
                report_id: components["schemas"]["Uuid"];
                reason: components["schemas"]["PoiDuplicateReason"];
                created_at: string;
            }[];
            next_reports_cursor?: string | null;
        };
        DecidePoiDuplicateCase: {
            action: "confirm" | "reconfirm";
            case_revision_id: components["schemas"]["Uuid"];
            reason: components["schemas"]["PoiDuplicateReason"];
            primary_poi_id: components["schemas"]["Uuid"];
            poi_revisions: components["schemas"]["PoiDuplicateReviewedCards"];
        } | {
            action: "reject";
            case_revision_id: components["schemas"]["Uuid"];
            reason: components["schemas"]["PoiDuplicateReason"];
            poi_revisions?: components["schemas"]["PoiDuplicateReviewedCards"];
        } | {
            action: "withdraw";
            case_revision_id: components["schemas"]["Uuid"];
            reason: components["schemas"]["PoiDuplicateReason"];
            decision_id: components["schemas"]["Uuid"];
        };
        PoiDuplicateReviewedCards: {
            poi_id: components["schemas"]["Uuid"];
            poi_revision_id: components["schemas"]["Uuid"];
        }[];
        PoiDuplicateDecisionReceipt: {
            decision_id: components["schemas"]["Uuid"];
            action: "confirm" | "reject" | "reconfirm" | "withdraw";
        };
        Problem: {
            type: string;
            title: string;
            status: number;
            code: string;
            request_id: components["schemas"]["Uuid"];
            current_trip_revision_id?: components["schemas"]["Uuid"];
            current_route_revision_id?: components["schemas"]["Uuid"];
            current_poi_revision_id?: components["schemas"]["Uuid"];
            primary_poi_id?: components["schemas"]["Uuid"];
            blocked_day_number?: number;
            destination_options?: string[];
            route_connection?: components["schemas"]["RouteConnectionProblemDetails"];
            collection_count?: number;
            removal_confirmation?: components["schemas"]["PoiSaveRemovalConfirmation"];
        };
        RouteConnectionProblemDetails: {
            start_point_id: components["schemas"]["Uuid"];
            end_point_id: components["schemas"]["Uuid"];
            reason: "coincident_points" | "snap_required" | "unavailable";
        };
    };
    responses: {
        PoiAuthorSubscriptionStatusResult: {
            headers: {
                "Cache-Control"?: "private, no-store";
                Vary?: "Cookie";
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["PoiAuthorSubscriptionStatus"];
            };
        };
        PoiAuthorSubscriptionPreferencesResult: {
            headers: {
                "Cache-Control"?: "private, no-store";
                Vary?: "Cookie";
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["PoiAuthorSubscriptionPreferences"];
            };
        };
        PoiCollectionResult: {
            headers: {
                "Cache-Control"?: "private, no-store";
                Vary?: "Cookie";
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["PoiCollection"];
            };
        };
        PoiCollectionMutation: {
            headers: {
                "Cache-Control"?: "private, no-store";
                Vary?: "Cookie";
                [name: string]: unknown;
            };
            content?: never;
        };
        PoiCollectionKeyConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        PoiSaveCollectionsChanged: {
            headers: {
                "Cache-Control"?: "private, no-store";
                Vary?: "Cookie";
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "POI_SAVE_COLLECTIONS_CHANGED";
                    collection_count: number;
                    removal_confirmation: components["schemas"]["PoiSaveRemovalConfirmation"];
                };
            };
        };
        PoiRatingResult: {
            headers: {
                "Cache-Control"?: "private, no-store";
                Vary?: "Cookie";
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["PoiRating"];
            };
        };
        PoiRatingForbidden: {
            headers: {
                "Cache-Control"?: "private, no-store";
                Vary?: "Cookie";
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 403;
                    code?: "CSRF_REJECTED" | "POI_RATING_OWN";
                };
            };
        };
        PoiRatingConflict: {
            headers: {
                "Cache-Control"?: "private, no-store";
                Vary?: "Cookie";
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "POI_RATING_CONTEXT_CHANGED" | "POI_RATING_STATE_CHANGED" | "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        PoiSaveStatus: {
            headers: {
                "Cache-Control"?: "private, no-store";
                Vary?: "Cookie";
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["PoiSaveStatus"];
            };
        };
        ConversationInvalidRequest: {
            headers: {
                "Cache-Control": components["headers"]["ConversationCacheControl"];
                Vary: components["headers"]["ConversationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 400;
                    code?: "INVALID_REQUEST";
                };
            };
        };
        ConversationSessionRequired: {
            headers: {
                "Cache-Control": components["headers"]["ConversationCacheControl"];
                Vary: components["headers"]["ConversationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 401;
                    code?: "SESSION_REQUIRED";
                };
            };
        };
        ConversationCsrfRejected: {
            headers: {
                "Cache-Control": components["headers"]["ConversationCacheControl"];
                Vary: components["headers"]["ConversationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 403;
                    code?: "CSRF_REJECTED";
                };
            };
        };
        ConversationSendForbidden: {
            headers: {
                "Cache-Control": components["headers"]["ConversationCacheControl"];
                Vary: components["headers"]["ConversationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 403;
                    code?: "CSRF_REJECTED" | "CONVERSATION_READ_ONLY";
                };
            };
        };
        ConversationNotFound: {
            headers: {
                "Cache-Control": components["headers"]["ConversationCacheControl"];
                Vary: components["headers"]["ConversationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 404;
                    code?: "NOT_FOUND";
                };
            };
        };
        ConversationMessageConflict: {
            headers: {
                "Cache-Control": components["headers"]["ConversationCacheControl"];
                Vary: components["headers"]["ConversationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        ConversationUnavailable: {
            headers: {
                "Cache-Control": components["headers"]["ConversationCacheControl"];
                Vary: components["headers"]["ConversationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 503;
                    code?: "DEPENDENCY_UNAVAILABLE";
                };
            };
        };
        NotificationPushSubscriptionConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "PUSH_SUBSCRIPTION_CONFLICT";
                };
            };
        };
        GeoInvalidRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 400;
                    code?: "INVALID_REQUEST";
                };
            };
        };
        GeoSessionRequired: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 401;
                    code?: "SESSION_REQUIRED";
                };
            };
        };
        GeoCsrfRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 403;
                    code?: "CSRF_REJECTED";
                };
            };
        };
        PoiCommentStateChanged: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "FEED_COMMENT_STATE_CHANGED";
                };
            };
        };
        GeoNotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 404;
                    code?: "NOT_FOUND";
                };
            };
        };
        GeoRouteConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": (components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED";
                }) | (components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "ROUTE_REVISION_CONFLICT";
                });
            };
        };
        GeoRouteReplaceConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED" | "ROUTE_REVISION_CONFLICT" | "POI_MERGED";
                };
            };
        };
        RouteDayCopyRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_ROUTE_TOPOLOGY" | "ROUTE_GEOMETRY_RESTRICTED";
                };
            };
        };
        RouteDayCopyConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "TRIP_REVISION_CONFLICT" | "ROUTE_REVISION_CONFLICT" | "IDEMPOTENCY_KEY_REUSED" | "COPY_RESULT_RESTRICTED";
                };
            };
        };
        GeoRouteFileImportConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "ROUTE_IMPORT_NOT_EMPTY" | "ROUTE_REVISION_CONFLICT" | "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        GeoRouteFileInvalidTopology: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_ROUTE_TOPOLOGY";
                };
            };
        };
        GeoRouteFileRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_ROUTE_TOPOLOGY" | "ROUTE_GEOMETRY_RESTRICTED";
                };
            };
        };
        GeoRouteReadConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "ROUTE_REVISION_CONFLICT";
                };
            };
        };
        GeoPoiConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": (components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED";
                }) | (components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "POI_REVISION_CONFLICT";
                });
            };
        };
        GeoKeyReused: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        GeoPoiReplacementPreviewConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "POI_REPLACEMENT_PREVIEW_CHANGED" | "IDEMPOTENCY_KEY_REUSED" | "POI_MERGED";
                };
            };
        };
        GeoPoiReplacementUndoConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "POI_REPLACEMENT_CONFLICT" | "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        GeoPoiReplacementRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "POI_SCOPE_RESTRICTED" | "ROUTE_GEOMETRY_RESTRICTED";
                };
            };
        };
        ExistingPoiReportReceipt: {
            headers: {
                "Cache-Control": components["headers"]["PoiReportPrivateCache"];
                Vary: components["headers"]["PoiReportViewerVary"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["PoiReportReceipt"];
            };
        };
        NewPoiReportReceipt: {
            headers: {
                "Cache-Control": components["headers"]["PoiReportPrivateCache"];
                Vary: components["headers"]["PoiReportViewerVary"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["PoiReportReceipt"];
            };
        };
        GeoPoiPublicationDecisionConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "POI_REVISION_CONFLICT" | "POI_REPORT_CASE_CONFLICT" | "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        GeoPoiReportConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["PoiReportConflictProblem"] & {
                    code?: "POI_REVISION_CONFLICT" | "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        GeoPoiReportCaseConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["PoiReportConflictProblem"] & {
                    code?: "POI_REPORT_CASE_CONFLICT" | "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        GeoPoiDuplicateCaseConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "POI_DUPLICATE_CASE_CONFLICT" | "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        GeoPoiDuplicateConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED" | "POI_DUPLICATE_CONFIRMATION_REQUIRED";
                };
            };
        };
        GeoPoiMerged: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "POI_MERGED";
                };
            };
        };
        GeoPoiAttachmentConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED" | "POI_DUPLICATE_CONFIRMATION_REQUIRED" | "POI_MERGED";
                };
            };
        };
        GeoRouteRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_ROUTE_TOPOLOGY";
                }) | (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "ROUTE_BUILD_UNAVAILABLE";
                }) | (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "SNAP_CONFIRMATION_REQUIRED";
                }) | (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "ROUTE_GEOMETRY_RESTRICTED";
                }) | (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "POI_SCOPE_RESTRICTED";
                });
            };
        };
        GeoSplitRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_SPLIT_POSITION";
                }) | (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "ROUTE_GEOMETRY_RESTRICTED";
                });
            };
        };
        GeoMergeRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_ROUTE_MERGE" | "ROUTE_MERGE_POINT_HAS_DATA" | "ROUTE_GEOMETRY_RESTRICTED";
                };
            };
        };
        GeoReorderPreviewRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_ROUTE_REORDER" | "ROUTE_GEOMETRY_RESTRICTED" | "ROUTE_HAS_GAPS";
                }) | (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "ROUTE_REORDER_CONNECTION_UNAVAILABLE";
                    route_connection: components["schemas"]["RouteConnectionProblemDetails"];
                });
            };
        };
        GeoReorderRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": ((components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_ROUTE_REORDER" | "ROUTE_GEOMETRY_RESTRICTED" | "ROUTE_HAS_GAPS";
                }) | (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "ROUTE_REORDER_CONNECTION_UNAVAILABLE";
                    route_connection: components["schemas"]["RouteConnectionProblemDetails"];
                })) | (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "ROUTE_REORDER_PREVIEW_CHANGED";
                });
            };
        };
        GeoGapConnectionRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_ROUTE_GAP" | "ROUTE_GEOMETRY_RESTRICTED";
                }) | (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "ROUTE_GAP_CONNECTION_UNAVAILABLE";
                    route_connection: components["schemas"]["RouteConnectionProblemDetails"];
                });
            };
        };
        GeoGeometryRestricted: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "ROUTE_GEOMETRY_RESTRICTED";
                };
            };
        };
        GeoPoiCreationRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_POI_CATEGORY";
                }) | (components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "POI_SCOPE_RESTRICTED";
                });
            };
        };
        GeoPoiScopeRestricted: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "POI_SCOPE_RESTRICTED";
                };
            };
        };
        GeoPlaceSearchRateLimited: {
            headers: {
                "Retry-After"?: number;
                "Cache-Control"?: "private, no-store";
                Vary?: "Cookie";
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 429;
                    code?: "RATE_LIMITED";
                };
            };
        };
        GeoUnavailable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 503;
                    code?: "DEPENDENCY_UNAVAILABLE";
                };
            };
        };
        CheckoutConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                };
            };
        };
        TravelInvalidRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 400;
                    code?: "INVALID_REQUEST";
                };
            };
        };
        TravelSessionRequired: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 401;
                    code?: "SESSION_REQUIRED";
                };
            };
        };
        TravelCsrfRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 403;
                    code?: "CSRF_REJECTED";
                };
            };
        };
        TravelDraftNotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 404;
                    code?: "NOT_FOUND";
                };
            };
        };
        PublicRouteNotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 404;
                    code?: "NOT_FOUND";
                };
            };
        };
        EquipmentWriteConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED" | "EQUIPMENT_DETAILS_CONFLICT";
                };
            };
        };
        TravelKeyReused: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        OwnTripFavorite: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "TRIP_FAVORITE_OWN";
                };
            };
        };
        TravelApplicationUnavailable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "TRIP_APPLICATION_UNAVAILABLE";
                };
            };
        };
        TravelInvitationWriteConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "TRIP_APPLICATION_UNAVAILABLE" | "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        TripFriendInvitationInvalidRequest: {
            headers: {
                "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                Vary: components["headers"]["TripFriendInvitationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 400;
                    code?: "INVALID_REQUEST";
                };
            };
        };
        TripFriendInvitationSessionRequired: {
            headers: {
                "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                Vary: components["headers"]["TripFriendInvitationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 401;
                    code?: "SESSION_REQUIRED";
                };
            };
        };
        TripFriendInvitationCsrfRejected: {
            headers: {
                "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                Vary: components["headers"]["TripFriendInvitationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 403;
                    code?: "CSRF_REJECTED";
                };
            };
        };
        TripFriendInvitationNotFound: {
            headers: {
                "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                Vary: components["headers"]["TripFriendInvitationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 404;
                    code?: "NOT_FOUND";
                };
            };
        };
        TripFriendInvitationSendConflict: {
            headers: {
                "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                Vary: components["headers"]["TripFriendInvitationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED" | "TRIP_INVITATION_ENROLLMENT_CLOSED" | "TRIP_INVITATION_RECIPIENT_UNAVAILABLE" | "TRIP_INVITATION_CANDIDATE_CHANGED";
                };
            };
        };
        TripFriendInvitationRevokeConflict: {
            headers: {
                "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                Vary: components["headers"]["TripFriendInvitationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "TRIP_INVITATION_ALREADY_ANSWERED";
                };
            };
        };
        TripFriendInvitationResponseConflict: {
            headers: {
                "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                Vary: components["headers"]["TripFriendInvitationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED" | "TRIP_INVITATION_ADMISSION_CHANGED" | "TRIP_INVITATION_FULL" | "TRIP_INVITATION_PARTICIPATION_EXISTS" | "TRIP_INVITATION_ALREADY_ANSWERED";
                };
            };
        };
        TripFriendInvitationUnavailable: {
            headers: {
                "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                Vary: components["headers"]["TripFriendInvitationVary"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 503;
                    code?: "DEPENDENCY_UNAVAILABLE";
                };
            };
        };
        TravelWriteConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": (components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "TRIP_REVISION_CONFLICT";
                }) | (components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED";
                });
            };
        };
        InvalidPublicationManifest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_PUBLICATION_MANIFEST";
                };
            };
        };
        TravelInvalidDates: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "INVALID_TRIP_DATES";
                };
            };
        };
        TravelUnavailable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 503;
                    code?: "DEPENDENCY_UNAVAILABLE";
                };
            };
        };
        IdentityInvalidRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 400;
                    code?: "INVALID_REQUEST";
                };
            };
        };
        IdentitySessionRequired: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 401;
                    code?: "SESSION_REQUIRED";
                };
            };
        };
        IdentityCsrfRejected: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 403;
                    code?: "CSRF_REJECTED";
                };
            };
        };
        IdentityNotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 404;
                    code?: "NOT_FOUND";
                };
            };
        };
        IdentityDeletionUnauthorized: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 401;
                    code?: "SESSION_REQUIRED" | "INVALID_CREDENTIALS";
                };
            };
        };
        IdentityDeletionNotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 404;
                    code?: "NOT_FOUND";
                };
            };
        };
        IdentityDeletionPreviewConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "ACCOUNT_DELETION_IN_PROGRESS" | "ACCOUNT_DELETION_SUPPORT_REQUIRED";
                };
            };
        };
        IdentityDeletionConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "ACCOUNT_DELETION_PREVIEW_STALE" | "IDEMPOTENCY_KEY_REUSED" | "ACCOUNT_DELETION_IN_PROGRESS" | "ACCOUNT_DELETION_SUPPORT_REQUIRED";
                };
            };
        };
        AdminTripCompletionNotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 404;
                    code?: "NOT_FOUND";
                };
            };
        };
        AdminTripCompletionRevokeConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "TRIP_COMPLETION_VERSION_CONFLICT" | "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        FriendRequestNotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 404;
                    code?: "NOT_FOUND";
                };
            };
        };
        FriendRequestKeyReused: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        FriendRequestAlreadyHandled: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "FRIEND_REQUEST_ALREADY_HANDLED";
                };
            };
        };
        IdentityRateLimited: {
            headers: {
                "Retry-After"?: number;
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 429;
                    code?: "RATE_LIMITED";
                };
            };
        };
        IdentityUnavailable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 503;
                    code?: "DEPENDENCY_UNAVAILABLE";
                };
            };
        };
        BadRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        Unauthenticated: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        ForbiddenRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        NotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        OrganizationDepartureConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "TRIP_REVISION_CONFLICT" | "TRIP_DEPARTURE_DATES_CONFLICT" | "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        DepartureChangeConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 409;
                    code?: "TRIP_REVISION_CONFLICT" | "TRIP_DEPARTURE_DATES_CONFLICT" | "ROUTE_REVISION_CONFLICT" | "IDEMPOTENCY_KEY_REUSED";
                };
            };
        };
        DepartureChangePreconditionFailed: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"] & {
                    status?: 422;
                    code?: "PUBLICATION_PRECONDITION_FAILED" | "INVALID_TRIP_DATES" | "POI_PUBLICATION_RESTRICTED";
                };
            };
        };
        Conflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        Unprocessable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        Unavailable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
    };
    parameters: {
        PoiCollectionId: components["schemas"]["Uuid"];
        ConversationId: components["schemas"]["Uuid"];
        ConversationCursor: string;
        IncludeApplicationNotifications: boolean;
        IncludeParticipationConfirmations: boolean;
        IncludeApplicationDeclines: boolean;
        IncludeParticipationRemovals: boolean;
        IncludeFriendInvitations: boolean;
        IncludePoiActivity: boolean;
        IncludePoiAuthorSubscriptions: boolean;
        IncludeDepartureCancellations: boolean;
        IncludeDepartureReschedules: boolean;
        IdentityOrigin: string;
        TravelDayId: components["schemas"]["Uuid"];
        MyTripsCursor: components["schemas"]["Uuid"];
        MyTripsLimit: number;
        TripCoverId: components["schemas"]["Uuid"];
        TripInvitationId: components["schemas"]["Uuid"];
        OrganizationId: components["schemas"]["Uuid"];
        OrganizationTemplateId: components["schemas"]["Uuid"];
        TripId: components["schemas"]["Uuid"];
        RouteId: components["schemas"]["Uuid"];
        RouteDraftReadRevision: components["schemas"]["Uuid"];
        CatalogTrackId: components["schemas"]["Uuid"];
        CatalogPublicationId: components["schemas"]["Uuid"];
        CatalogRouteRevisionId: components["schemas"]["Uuid"];
        PoiId: components["schemas"]["Uuid"];
        PoiPublicScope: "global";
        IdempotencyKey: components["schemas"]["Uuid"];
        CsrfToken: string;
        Bbox: number[];
        PoiDuplicateCaseId: components["schemas"]["Uuid"];
        PoiReportCaseId: components["schemas"]["Uuid"];
        Cursor: string;
        Limit: number;
    };
    requestBodies: {
        EmptyJsonCommand: {
            content: {
                "application/json": Record<string, never>;
            };
        };
    };
    headers: {
        ConversationCacheControl: "private, no-store";
        ConversationVary: "Cookie";
        TripFriendInvitationCacheControl: "private, no-store";
        TripFriendInvitationVary: "Cookie";
        PoiReportPrivateCache: "private, no-store";
        PoiReportViewerVary: "Cookie";
    };
}
export interface operations {
    readIdentityRegistrationDocuments: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        terms_version: string;
                        terms_url: string;
                        privacy_url: string;
                    };
                };
            };
            404: components["responses"]["IdentityNotFound"];
        };
    };
    previewIdentityAccountDeletion: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "no-store";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["IdentityAccountDeletionPreview"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            409: components["responses"]["IdentityDeletionPreviewConflict"];
            429: components["responses"]["IdentityRateLimited"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    confirmIdentityAccountDeletion: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConfirmIdentityDeletionRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "no-store";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        operation_id: components["schemas"]["Uuid"];
                        state: "completed";
                    };
                };
            };
            202: {
                headers: {
                    "Cache-Control"?: "no-store";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        operation_id: components["schemas"]["Uuid"];
                        state: "processing";
                    };
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentityDeletionUnauthorized"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["IdentityDeletionNotFound"];
            409: components["responses"]["IdentityDeletionConflict"];
            429: components["responses"]["IdentityRateLimited"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    readIdentityAccountDeletionStatus: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["IdentityDeletionStatusRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "no-store";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["IdentityDeletionStatus"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["IdentityDeletionNotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    listEquipmentLibrary: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EquipmentLibrary"];
                };
            };
            401: components["responses"]["TravelSessionRequired"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    createPersonalEquipment: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreatePersonalEquipmentRequest"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EquipmentLibraryItem"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["EquipmentWriteConflict"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    listMyTripDrafts: {
        parameters: {
            query?: {
                cursor?: components["parameters"]["MyTripsCursor"];
                limit?: components["parameters"]["MyTripsLimit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MyTripDraftList"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    listMyOrganizations: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MyOrganizationList"];
                };
            };
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["Unavailable"];
        };
    };
    getOrganizationPublicProfile: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                organizationId: components["parameters"]["OrganizationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrganizationPublicProfile"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["Unavailable"];
        };
    };
    getOrganizationAchievementProgress: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                organizationId: components["parameters"]["OrganizationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrganizationAchievementProgress"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["Unavailable"];
        };
    };
    createOrganization: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateOrganizationRequest"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreatedOrganization"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["Unavailable"];
        };
    };
    listOrganizationMembers: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                organizationId: components["parameters"]["OrganizationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrganizationMemberList"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["Unavailable"];
        };
    };
    updateOrganizationDepartureEditor: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                userId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    enabled: boolean;
                };
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrganizationMember"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["Unavailable"];
        };
    };
    listOrganizationTemplates: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                organizationId: components["parameters"]["OrganizationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrganizationTemplateList"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    createOrganizationTemplate: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                organizationId: components["parameters"]["OrganizationId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateOrganizationTemplateRequest"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrganizationTemplate"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["TravelKeyReused"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    readOrganizationTemplate: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                templateId: components["parameters"]["OrganizationTemplateId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrganizationTemplate"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    updateOrganizationTemplate: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                templateId: components["parameters"]["OrganizationTemplateId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateOrganizationTemplateRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrganizationTemplate"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["OrganizationDepartureConflict"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    listOrganizationDepartures: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                templateId: components["parameters"]["OrganizationTemplateId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrganizationDepartureList"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    createOrganizationDeparture: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                templateId: components["parameters"]["OrganizationTemplateId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateOrganizationDepartureRequest"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrganizationDeparture"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["OrganizationDepartureConflict"];
            422: components["responses"]["TravelInvalidDates"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    updateOrganizationDeparturePrice: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                templateId: components["parameters"]["OrganizationTemplateId"];
                departureId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateOrganizationDeparturePrice"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OrganizationDeparture"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["OrganizationDepartureConflict"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    previewDepartureChange: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                templateId: components["parameters"]["OrganizationTemplateId"];
                departureId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DepartureCancellationRequest"] | components["schemas"]["DepartureRescheduleRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DepartureCancellationPreview"] | components["schemas"]["DepartureReschedulePreview"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["DepartureChangeConflict"];
            422: components["responses"]["DepartureChangePreconditionFailed"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    confirmDepartureChange: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                templateId: components["parameters"]["OrganizationTemplateId"];
                departureId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DepartureChangeConfirmation"];
            };
        };
        responses: {
            200: {
                headers: {
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DepartureCancellationResult"];
                };
            };
            202: {
                headers: {
                    Location?: string;
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DepartureReschedulePending"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["DepartureChangeConflict"];
            422: components["responses"]["DepartureChangePreconditionFailed"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    readDepartureChange: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                templateId: components["parameters"]["OrganizationTemplateId"];
                departureId: components["schemas"]["Uuid"];
                operationId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DepartureReschedulePending"] | components["schemas"]["DepartureRescheduleSucceeded"] | components["schemas"]["DepartureRescheduleFailed"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    previewDepartureSeries: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                templateId: components["parameters"]["OrganizationTemplateId"];
                departureId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DepartureSeriesSelection"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DepartureSeriesPreview"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["NotFound"];
            422: components["responses"]["TravelInvalidDates"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    confirmDepartureSeries: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                templateId: components["parameters"]["OrganizationTemplateId"];
                departureId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DepartureSeriesConfirmation"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DepartureSeriesResult"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["OrganizationDepartureConflict"];
            422: components["responses"]["TravelInvalidDates"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    readDepartureSeries: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                organizationId: components["parameters"]["OrganizationId"];
                templateId: components["parameters"]["OrganizationTemplateId"];
                departureId: components["schemas"]["Uuid"];
                key: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DepartureSeriesResult"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    listAccountTrips: {
        parameters: {
            query?: {
                collection?: "all" | "created" | "participation" | "pending" | "joined" | "favorites";
                status?: "all" | "draft" | "published" | "starting_soon" | "in_progress" | "completed" | "cancelled" | "archived";
                query?: string;
                cursor?: components["parameters"]["MyTripsCursor"];
                limit?: components["parameters"]["MyTripsLimit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AccountTripPage"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getAccountOverview: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AccountOverview"];
                };
            };
            401: components["responses"]["TravelSessionRequired"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getPublicProfileOverview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicProfileOverview"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            404: components["responses"]["IdentityNotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getVisitingProfile: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VisitingProfile"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["IdentityNotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    completeTrip: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["schemas"]["Uuid"];
            };
            path: {
                tripId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    trip_revision_id: components["schemas"]["Uuid"];
                };
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripDraft"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["Unprocessable"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getTripCompletion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                tripId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripCompletion"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            503: components["responses"]["Unavailable"];
        };
    };
    confirmTripCompletion: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripCompletion"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["Unavailable"];
        };
    };
    tripReviews: {
        parameters: {
            query?: {
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripReviewsPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["Unavailable"];
        };
    };
    saveTripReview: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TripReviewInput"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripReviewSaved"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["Unavailable"];
        };
    };
    reportTripReview: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
                reviewId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TripReviewReportInput"];
            };
        };
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["Unavailable"];
        };
    };
    listTripReviewReplies: {
        parameters: {
            query?: {
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
                reviewId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripReviewRepliesPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["Unavailable"];
        };
    };
    createTripReviewReply: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
                reviewId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TripReviewReplyInput"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripReviewReply"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["Unavailable"];
        };
    };
    setTripReviewUseful: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
                reviewId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TripReviewUsefulInput"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripReviewUseful"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["Unavailable"];
        };
    };
    reportTripReviewReply: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
                reviewId: components["schemas"]["Uuid"];
                replyId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TripReviewReportInput"];
            };
        };
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["Unavailable"];
        };
    };
    getAdminTripCompletion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
                participantId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminTripCompletionConfirmed"] | components["schemas"]["AdminTripCompletionRevoked"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["AdminTripCompletionNotFound"];
            503: components["responses"]["Unavailable"];
        };
    };
    revokeAdminTripCompletion: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                completionId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AdminTripCompletionRevokeRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminTripCompletionRevoked"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["AdminTripCompletionNotFound"];
            409: components["responses"]["AdminTripCompletionRevokeConflict"];
            503: components["responses"]["Unavailable"];
        };
    };
    listRouteMedia: {
        parameters: {
            query: {
                route_revision_id: components["schemas"]["Uuid"];
            };
            header?: never;
            path: {
                routeId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: {
                            id: components["schemas"]["Uuid"];
                            object_id: components["schemas"]["Uuid"];
                            source: "point" | "track";
                            href: string;
                        }[];
                    };
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["GeoRouteReadConflict"];
            422: components["responses"]["GeoGeometryRestricted"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    addRouteMedia: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["schemas"]["Uuid"];
            };
            path: {
                routeId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    route_revision_id: components["schemas"]["Uuid"];
                    point_id?: components["schemas"]["Uuid"];
                    track_id?: components["schemas"]["Uuid"];
                    content_type: "image/jpeg" | "image/png" | "image/webp";
                    data_base64: string;
                } & (unknown | unknown);
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        route_id: components["schemas"]["Uuid"];
                        route_revision_id: components["schemas"]["Uuid"];
                        media_id: components["schemas"]["Uuid"];
                    };
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["GeoRouteConflict"];
            422: components["responses"]["GeoGeometryRestricted"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listFeed: {
        parameters: {
            query: {
                audience: "friends" | "world";
                author?: components["schemas"]["Uuid"];
                cursor?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    listFeedPeople: {
        parameters: {
            query?: {
                q?: string;
                kind?: "all" | "friends";
                sort?: "recent" | "rating";
                cursor?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedPeoplePage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    createFeedPost: {
        parameters: {
            query?: never;
            header?: {
                "Idempotency-Key"?: components["schemas"]["Uuid"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FeedPostInput"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedPost"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    updateFeedPost: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FeedPostInput"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedPost"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    deleteFeedPost: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    uploadFeedMedia: {
        parameters: {
            query?: never;
            header?: {
                "Idempotency-Key"?: components["schemas"]["Uuid"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FeedMediaInput"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedMediaReceipt"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    listFeedStories: {
        parameters: {
            query: {
                audience: components["schemas"]["FeedAudience"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedStoriesPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    createFeedStories: {
        parameters: {
            query?: never;
            header?: {
                "Idempotency-Key"?: components["schemas"]["Uuid"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FeedStoryInput"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedStoryBatch"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    deleteFeedStory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    seeFeedStory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    recordFeedView: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                kind: components["schemas"]["FeedEntryKind"];
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedMetrics"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    likeFeedEntry: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                kind: components["schemas"]["FeedEntryKind"];
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedMetrics"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    unlikeFeedEntry: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                kind: components["schemas"]["FeedEntryKind"];
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedMetrics"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    listFeedComments: {
        parameters: {
            query?: {
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path: {
                kind: components["schemas"]["FeedEntryKind"];
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedCommentPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    createFeedComment: {
        parameters: {
            query?: never;
            header?: {
                "Idempotency-Key"?: components["schemas"]["Uuid"];
            };
            path: {
                kind: components["schemas"]["FeedEntryKind"];
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FeedCommentInput"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedComment"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    updateFeedComment: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                kind: components["schemas"]["FeedEntryKind"];
                id: components["schemas"]["Uuid"];
                comment_id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FeedCommentEdit"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedComment"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    deleteFeedComment: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                kind: components["schemas"]["FeedEntryKind"];
                id: components["schemas"]["Uuid"];
                comment_id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    likeFeedComment: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                kind: components["schemas"]["FeedEntryKind"];
                id: components["schemas"]["Uuid"];
                comment_id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedCommentReaction"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    unlikeFeedComment: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                kind: components["schemas"]["FeedEntryKind"];
                id: components["schemas"]["Uuid"];
                comment_id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FeedCommentReaction"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    reportFeedEntry: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                kind: components["schemas"]["FeedEntryKind"];
                id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FeedReportInput"];
            };
        };
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    reportFeedComment: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                kind: components["schemas"]["FeedEntryKind"];
                id: components["schemas"]["Uuid"];
                comment_id: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FeedCommentReportInput"];
            };
        };
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    listAdminFeedCommentReports: {
        parameters: {
            query?: {
                status?: "pending" | "resolved";
                q?: string;
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminFeedCommentReportPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getAdminFeedCommentReport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                reportId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminFeedCommentReportDetail"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    decideAdminFeedCommentReport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                reportId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AdminFeedCommentReportDecisionInput"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminFeedCommentReportDetail"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    listAdminPoiCommentReports: {
        parameters: {
            query?: {
                status?: "pending" | "resolved";
                q?: string;
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminPoiCommentReportPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getAdminPoiCommentReport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                reportId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminPoiCommentReportDetail"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    decideAdminPoiCommentReport: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                reportId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AdminFeedCommentReportDecisionInput"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminPoiCommentReportDetail"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["PoiCommentStateChanged"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listAdminFeedEntryReports: {
        parameters: {
            query?: {
                status?: "pending" | "resolved";
                q?: string;
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminFeedEntryReportPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getAdminFeedEntryReport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                reportId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminFeedEntryReportDetail"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    decideAdminFeedEntryReport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                reportId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AdminFeedCommentReportDecisionInput"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminFeedEntryReportDetail"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    listAdminTripReviewReports: {
        parameters: {
            query?: {
                status?: "pending" | "resolved";
                q?: string;
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminTripReviewReportPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getAdminTripReviewReport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                reportId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminTripReviewReportDetail"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    decideAdminTripReviewReport: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                reportId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AdminTripReviewReportDecisionInput"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminTripReviewReportDetail"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["ForbiddenRequest"];
            404: components["responses"]["NotFound"];
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    listFriends: {
        parameters: {
            query: {
                kind: components["schemas"]["FriendsKind"];
                cursor?: components["schemas"]["Uuid"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FriendsPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getIncomingFriendRequestCount: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FriendRequestCount"];
                };
            };
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getFriendshipState: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                userId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FriendshipState"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["IdentityNotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    sendFriendRequest: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                userId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FriendshipState"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["IdentityNotFound"];
            409: components["responses"]["FriendRequestKeyReused"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    respondToFriendRequest: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                requestId: components["schemas"]["Uuid"];
                action: components["schemas"]["FriendRequestAction"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["FriendRequestNotFound"];
            409: components["responses"]["FriendRequestAlreadyHandled"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    findCheckoutOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CheckoutStatus"] | null;
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            404: components["responses"]["TravelDraftNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    createCheckoutOrder: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateCheckoutOrder"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CheckoutStatus"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["CheckoutConflict"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    readCheckoutOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                orderId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CheckoutStatus"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            404: components["responses"]["TravelDraftNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    payCheckoutOrderInTest: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                orderId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CheckoutStatus"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["CheckoutConflict"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    cancelCheckoutOrder: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                orderId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CheckoutStatus"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["CheckoutConflict"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getTripFavorite: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripFavoriteState"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    setTripFavorite: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    saved: boolean;
                };
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripFavoriteState"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["OwnTripFavorite"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getTripRoster: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripRoster"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            404: components["responses"]["TravelDraftNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    updateTripRoster: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
                entryId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    action: "accept" | "decline" | "remove";
                };
            };
        };
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["TravelApplicationUnavailable"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getTripInvitationLink: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripInvitationLink"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            404: components["responses"]["TravelDraftNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    createTripInvitationLink: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripInvitationLink"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["TravelInvitationWriteConflict"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    revokeTripInvitationLink: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
                invitationId: components["parameters"]["TripInvitationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getTripInvitation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                invitationId: components["parameters"]["TripInvitationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripInvitation"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            404: components["responses"]["TravelDraftNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    acceptTripInvitation: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                invitationId: components["parameters"]["TripInvitationId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    admission_mode: components["schemas"]["TripAdmissionMode"];
                };
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        status: "pending" | "joined";
                    };
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["TravelApplicationUnavailable"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    listTripFriendInvitationCandidates: {
        parameters: {
            query?: {
                q?: string;
                cursor?: string;
                limit?: number;
            };
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                    Vary: components["headers"]["TripFriendInvitationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripFriendInvitationCandidatesPage"];
                };
            };
            400: components["responses"]["TripFriendInvitationInvalidRequest"];
            401: components["responses"]["TripFriendInvitationSessionRequired"];
            404: components["responses"]["TripFriendInvitationNotFound"];
            503: components["responses"]["TripFriendInvitationUnavailable"];
        };
    };
    sendTripFriendInvitation: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SendTripFriendInvitationRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                    Vary: components["headers"]["TripFriendInvitationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripFriendInvitationSendResult"];
                };
            };
            400: components["responses"]["TripFriendInvitationInvalidRequest"];
            401: components["responses"]["TripFriendInvitationSessionRequired"];
            403: components["responses"]["TripFriendInvitationCsrfRejected"];
            404: components["responses"]["TripFriendInvitationNotFound"];
            409: components["responses"]["TripFriendInvitationSendConflict"];
            503: components["responses"]["TripFriendInvitationUnavailable"];
        };
    };
    revokeTripFriendInvitation: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
                invitationId: components["parameters"]["TripInvitationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: {
                headers: {
                    "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                    Vary: components["headers"]["TripFriendInvitationVary"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["TripFriendInvitationInvalidRequest"];
            401: components["responses"]["TripFriendInvitationSessionRequired"];
            403: components["responses"]["TripFriendInvitationCsrfRejected"];
            404: components["responses"]["TripFriendInvitationNotFound"];
            409: components["responses"]["TripFriendInvitationRevokeConflict"];
            503: components["responses"]["TripFriendInvitationUnavailable"];
        };
    };
    getTripFriendInvitation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                invitationId: components["parameters"]["TripInvitationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                    Vary: components["headers"]["TripFriendInvitationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripFriendInvitation"];
                };
            };
            400: components["responses"]["TripFriendInvitationInvalidRequest"];
            401: components["responses"]["TripFriendInvitationSessionRequired"];
            404: components["responses"]["TripFriendInvitationNotFound"];
            503: components["responses"]["TripFriendInvitationUnavailable"];
        };
    };
    respondToTripFriendInvitation: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                invitationId: components["parameters"]["TripInvitationId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RespondToTripFriendInvitationRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["TripFriendInvitationCacheControl"];
                    Vary: components["headers"]["TripFriendInvitationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripFriendInvitationResponseResult"];
                };
            };
            400: components["responses"]["TripFriendInvitationInvalidRequest"];
            401: components["responses"]["TripFriendInvitationSessionRequired"];
            403: components["responses"]["TripFriendInvitationCsrfRejected"];
            404: components["responses"]["TripFriendInvitationNotFound"];
            409: components["responses"]["TripFriendInvitationResponseConflict"];
            503: components["responses"]["TripFriendInvitationUnavailable"];
        };
    };
    listNotifications: {
        parameters: {
            query?: {
                include_applications?: components["parameters"]["IncludeApplicationNotifications"];
                include_confirmations?: components["parameters"]["IncludeParticipationConfirmations"];
                include_declines?: components["parameters"]["IncludeApplicationDeclines"];
                include_removals?: components["parameters"]["IncludeParticipationRemovals"];
                include_friend_invitations?: components["parameters"]["IncludeFriendInvitations"];
                include_poi_activity?: components["parameters"]["IncludePoiActivity"];
                include_poi_author_subscriptions?: components["parameters"]["IncludePoiAuthorSubscriptions"];
                include_departure_cancellations?: components["parameters"]["IncludeDepartureCancellations"];
                include_departure_reschedules?: components["parameters"]["IncludeDepartureReschedules"];
                unread_only?: boolean;
                limit?: number;
                cursor?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotificationPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    readNotification: {
        parameters: {
            query?: {
                include_applications?: components["parameters"]["IncludeApplicationNotifications"];
                include_confirmations?: components["parameters"]["IncludeParticipationConfirmations"];
                include_declines?: components["parameters"]["IncludeApplicationDeclines"];
                include_removals?: components["parameters"]["IncludeParticipationRemovals"];
                include_friend_invitations?: components["parameters"]["IncludeFriendInvitations"];
                include_poi_activity?: components["parameters"]["IncludePoiActivity"];
                include_poi_author_subscriptions?: components["parameters"]["IncludePoiAuthorSubscriptions"];
                include_departure_cancellations?: components["parameters"]["IncludeDepartureCancellations"];
                include_departure_reschedules?: components["parameters"]["IncludeDepartureReschedules"];
                expected_invitation_id?: components["schemas"]["Uuid"];
            };
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                notificationId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["EmptyJsonCommand"];
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["IdentityNotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    readAllNotifications: {
        parameters: {
            query?: {
                include_applications?: components["parameters"]["IncludeApplicationNotifications"];
                include_confirmations?: components["parameters"]["IncludeParticipationConfirmations"];
                include_declines?: components["parameters"]["IncludeApplicationDeclines"];
                include_removals?: components["parameters"]["IncludeParticipationRemovals"];
                include_friend_invitations?: components["parameters"]["IncludeFriendInvitations"];
                include_poi_activity?: components["parameters"]["IncludePoiActivity"];
                include_poi_author_subscriptions?: components["parameters"]["IncludePoiAuthorSubscriptions"];
                include_departure_cancellations?: components["parameters"]["IncludeDepartureCancellations"];
                include_departure_reschedules?: components["parameters"]["IncludeDepartureReschedules"];
            };
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["EmptyJsonCommand"];
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getApplicationEmailPreferences: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApplicationEmailPreferences"];
                };
            };
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    updateApplicationEmailPreferences: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateApplicationEmailPreferences"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApplicationEmailPreferences"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getChatEmailPreferences: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ChatEmailPreferences"];
                };
            };
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    updateChatEmailPreferences: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateChatEmailPreferences"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ChatEmailPreferences"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getPoiActivityPreferences: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiActivityPreferences"];
                };
            };
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    updatePoiActivityPreferences: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiActivityPreferences"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiActivityPreferences"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getPoiAuthorSubscriptionPreferences: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["PoiAuthorSubscriptionPreferencesResult"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    updatePoiAuthorSubscriptionPreferences: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiAuthorSubscriptionPreferences"];
            };
        };
        responses: {
            200: components["responses"]["PoiAuthorSubscriptionPreferencesResult"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getNotificationPushConfiguration: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotificationPushConfiguration"];
                };
            };
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getNotificationPushSubscription: {
        parameters: {
            query?: {
                category?: "chat";
            };
            header?: never;
            path: {
                subscriptionId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotificationPushSubscriptionState"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    enableNotificationPushSubscription: {
        parameters: {
            query?: {
                category?: "chat";
            };
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                subscriptionId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["NotificationPushSubscription"];
            };
        };
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            409: components["responses"]["NotificationPushSubscriptionConflict"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    disableNotificationPushSubscription: {
        parameters: {
            query?: {
                category?: "chat";
            };
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                subscriptionId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    resolveChatPushNotification: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                notificationId: components["schemas"]["Uuid"];
                subscriptionId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ChatPushDestination"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    listConversations: {
        parameters: {
            query?: {
                cursor?: components["parameters"]["ConversationCursor"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationPage"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    searchConversations: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConversationListSearchRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationPage"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            403: components["responses"]["ConversationCsrfRejected"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    getConversationsUnreadCount: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationUnreadCount"];
                };
            };
            401: components["responses"]["ConversationSessionRequired"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    openDirectConversation: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["OpenDirectConversationRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationSummary"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            403: components["responses"]["ConversationCsrfRejected"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    getDirectConversationAccess: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                peerId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DirectConversationAccess"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    openTripConversation: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["OpenTripConversationRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationSummary"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            403: components["responses"]["ConversationCsrfRejected"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    getConversation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversationId: components["parameters"]["ConversationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationSummary"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    getConversationTripCover: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversationId: components["parameters"]["ConversationId"];
                coverId: components["parameters"]["TripCoverId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    "X-Content-Type-Options": "nosniff";
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                    "image/png": string;
                    "image/webp": string;
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    listConversationMessages: {
        parameters: {
            query?: {
                cursor?: components["parameters"]["ConversationCursor"];
            };
            header?: never;
            path: {
                conversationId: components["parameters"]["ConversationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationMessagePage"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    searchConversationMessages: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                conversationId: components["parameters"]["ConversationId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConversationMessageSearchRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationMessageSearchPage"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            403: components["responses"]["ConversationCsrfRejected"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    getConversationMessageWindow: {
        parameters: {
            query?: {
                cursor?: components["parameters"]["ConversationCursor"];
            };
            header?: never;
            path: {
                conversationId: components["parameters"]["ConversationId"];
                messageId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationHistoryWindow"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    listConversationAuthors: {
        parameters: {
            query?: {
                cursor?: components["parameters"]["ConversationCursor"];
            };
            header?: never;
            path: {
                conversationId: components["parameters"]["ConversationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationAuthorsPage"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    getConversationDetails: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversationId: components["parameters"]["ConversationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationDetails"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    sendConversationMessage: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                conversationId: components["parameters"]["ConversationId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SendConversationMessageRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationMessage"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            403: components["responses"]["ConversationSendForbidden"];
            404: components["responses"]["ConversationNotFound"];
            409: components["responses"]["ConversationMessageConflict"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    uploadConversationMedia: {
        parameters: {
            query: {
                kind: components["schemas"]["ConversationMediaKind"];
            };
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                conversationId: components["parameters"]["ConversationId"];
                mediaId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "audio/mp4": string;
                "audio/webm": string;
                "video/mp4": string;
                "video/webm": string;
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationMedia"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            403: components["responses"]["ConversationSendForbidden"];
            404: components["responses"]["ConversationNotFound"];
            409: components["responses"]["ConversationMessageConflict"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    uploadConversationAttachment: {
        parameters: {
            query: {
                kind: components["schemas"]["ConversationAttachmentKind"];
            };
            header: {
                "X-Attachment-Name": string;
                Origin: components["parameters"]["IdentityOrigin"];
                "X-CSRF-Token": components["parameters"]["CsrfToken"];
            };
            path: {
                conversationId: components["schemas"]["Uuid"];
                attachmentId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "image/jpeg": string;
                "image/png": string;
                "image/webp": string;
                "application/pdf": string;
                "video/mp4": string;
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationAttachment"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            403: components["responses"]["ConversationSendForbidden"];
            404: components["responses"]["ConversationNotFound"];
            409: components["responses"]["ConversationMessageConflict"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    downloadConversationAttachment: {
        parameters: {
            query?: {
                download?: "1";
            };
            header?: {
                Range?: string;
            };
            path: {
                conversationId: components["schemas"]["Uuid"];
                messageId: components["schemas"]["Uuid"];
                attachmentId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    "Content-Disposition"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                    "image/png": string;
                    "image/webp": string;
                    "application/pdf": string;
                    "video/mp4": string;
                };
            };
            206: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    "Content-Range"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "video/mp4": string;
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            416: {
                headers: {
                    "Content-Range"?: string;
                    [name: string]: unknown;
                };
                content?: never;
            };
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    readConversationMedia: {
        parameters: {
            query?: never;
            header?: {
                Range?: string;
            };
            path: {
                conversationId: components["parameters"]["ConversationId"];
                messageId: components["schemas"]["Uuid"];
                mediaId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    "Accept-Ranges"?: "bytes";
                    [name: string]: unknown;
                };
                content: {
                    "audio/mp4": string;
                    "video/mp4": string;
                };
            };
            206: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    "Accept-Ranges"?: "bytes";
                    "Content-Range"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "audio/mp4": string;
                    "video/mp4": string;
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            416: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    "Content-Range"?: string;
                    [name: string]: unknown;
                };
                content?: never;
            };
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    markConversationMediaListened: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                conversationId: components["parameters"]["ConversationId"];
                messageId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationMediaListened"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            403: components["responses"]["ConversationCsrfRejected"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    listConversationReactions: {
        parameters: {
            query: {
                message_ids: components["schemas"]["Uuid"][];
            };
            header?: never;
            path: {
                conversationId: components["parameters"]["ConversationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationReactionsPage"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    listConversationMessageReactionPeople: {
        parameters: {
            query?: {
                cursor?: components["parameters"]["ConversationCursor"];
                emoji?: components["schemas"]["ConversationReactionEmoji"];
            };
            header?: never;
            path: {
                conversationId: components["parameters"]["ConversationId"];
                messageId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationReactionPeoplePage"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    setConversationMessageReaction: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                conversationId: components["parameters"]["ConversationId"];
                messageId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetConversationReactionRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationReactions"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            403: components["responses"]["ConversationSendForbidden"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    markConversationRead: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                conversationId: components["parameters"]["ConversationId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MarkConversationReadRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationReadResult"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            403: components["responses"]["ConversationCsrfRejected"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    acknowledgeConversationDelivery: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                conversationId: components["parameters"]["ConversationId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AcknowledgeConversationDeliveryRequest"];
            };
        };
        responses: {
            204: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            403: components["responses"]["ConversationCsrfRejected"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    listConversationReceiptStatuses: {
        parameters: {
            query: {
                message_ids: components["schemas"]["ConversationReceiptMessageIds"];
            };
            header?: never;
            path: {
                conversationId: components["parameters"]["ConversationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationReceiptPage"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    listConversationMessageReaders: {
        parameters: {
            query?: {
                cursor?: components["parameters"]["ConversationCursor"];
            };
            header?: never;
            path: {
                conversationId: components["parameters"]["ConversationId"];
                messageId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["ConversationCacheControl"];
                    Vary: components["headers"]["ConversationVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationReadersPage"];
                };
            };
            400: components["responses"]["ConversationInvalidRequest"];
            401: components["responses"]["ConversationSessionRequired"];
            404: components["responses"]["ConversationNotFound"];
            503: components["responses"]["ConversationUnavailable"];
        };
    };
    createTripDraft: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateTripDraftRequest"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripDraft"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            409: components["responses"]["TravelKeyReused"];
            422: components["responses"]["TravelInvalidDates"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    updateTripDraft: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateTripDraftRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripDraft"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["TravelWriteConflict"];
            422: components["responses"]["TravelInvalidDates"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    publishTrip: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PublishCommand"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicationTerminal"];
                };
            };
            202: {
                headers: {
                    Location: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicationPending"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["TravelWriteConflict"];
            422: components["responses"]["InvalidPublicationManifest"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getPublicationOperation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
                operationId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicationOperation"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            404: components["responses"]["TravelDraftNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    unpublishTrip: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UnpublishCommand"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UnpublishResult"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["TravelWriteConflict"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    listPublicTrips: {
        parameters: {
            query?: {
                near?: number[];
                radius_km?: number;
                q?: string;
                trip_type?: ("foot" | "bicycle" | "car" | "combined")[];
                start_date?: string;
                end_date?: string;
                difficulty?: string;
                region?: string;
                organization_id?: components["schemas"]["Uuid"];
                bbox?: components["parameters"]["Bbox"];
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicTripPage"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getCatalogFilterOptions: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CatalogFilterOptions"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getCatalogParticipation: {
        parameters: {
            query: {
                trip_ids: components["schemas"]["Uuid"][];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        saved_trip_ids: components["schemas"]["Uuid"][];
                        owned_trip_ids: components["schemas"]["Uuid"][];
                        joined_trip_ids: components["schemas"]["Uuid"][];
                        viewer_id: components["schemas"]["Uuid"] | null;
                        trip_ids: components["schemas"]["Uuid"][];
                    };
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    requestTripParticipation: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    admission_mode?: components["schemas"]["TripAdmissionMode"];
                };
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        status: "pending" | "joined";
                    };
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["TravelApplicationUnavailable"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getPublicTrip: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicTrip"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            404: components["responses"]["TravelDraftNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getPublicTripRouteView: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicTripRouteView"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            404: components["responses"]["PublicRouteNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getPublicTripRouteScheme: {
        parameters: {
            query: {
                publication_id: components["parameters"]["CatalogPublicationId"];
                route_revision_id: components["parameters"]["CatalogRouteRevisionId"];
            };
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicTripRouteScheme"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            404: components["responses"]["PublicRouteNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getPublicTripRouteGeometry: {
        parameters: {
            query: {
                publication_id: components["parameters"]["CatalogPublicationId"];
                route_revision_id: components["parameters"]["CatalogRouteRevisionId"];
                bbox: string;
                zoom: number;
                cursor?: string;
            };
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicTripRouteGeometry"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            404: components["responses"]["PublicRouteNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getPublicTripRouteTrack: {
        parameters: {
            query: {
                publication_id: components["parameters"]["CatalogPublicationId"];
                route_revision_id: components["parameters"]["CatalogRouteRevisionId"];
            };
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
                routeId: components["parameters"]["RouteId"];
                trackId: components["parameters"]["CatalogTrackId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicTripRouteTrack"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            404: components["responses"]["PublicRouteNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getTripDraft: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripDraft"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            404: components["responses"]["TravelDraftNotFound"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    copyTripDraft: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TripDraftCopyCommand"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripDraftCopyResult"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["RouteDayCopyConflict"];
            422: components["responses"]["GeoGeometryRestricted"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    ensureTripDayRoute: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                dayId: components["parameters"]["TravelDayId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EnsureTripDayRouteRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripDraft"];
                };
            };
            400: components["responses"]["TravelInvalidRequest"];
            401: components["responses"]["TravelSessionRequired"];
            403: components["responses"]["TravelCsrfRejected"];
            404: components["responses"]["TravelDraftNotFound"];
            409: components["responses"]["TravelWriteConflict"];
            503: components["responses"]["TravelUnavailable"];
        };
    };
    getRouteDraft: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RouteDraft"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getRouteDraftView: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RouteDraftView"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getRouteDraftScheme: {
        parameters: {
            query: {
                route_revision_id: components["parameters"]["RouteDraftReadRevision"];
            };
            header?: never;
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RouteDraftScheme"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteReadConflict"];
            422: components["responses"]["GeoGeometryRestricted"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getRouteDraftGeometry: {
        parameters: {
            query: {
                route_revision_id: components["parameters"]["RouteDraftReadRevision"];
                bbox: string;
                zoom: number;
                cursor?: string;
                track_id?: components["schemas"]["Uuid"];
            };
            header?: never;
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RouteDraftGeometry"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteReadConflict"];
            422: components["responses"]["GeoGeometryRestricted"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    replaceRouteDraft: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReplaceRouteDraft"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadableRouteDraft"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteReplaceConflict"];
            422: components["responses"]["GeoRouteRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    previewRouteFile: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RouteFileInput"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RouteFilePreview"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            422: components["responses"]["GeoRouteFileInvalidTopology"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    importRouteFile: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ImportRouteFile"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadableRouteDraft"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteFileImportConflict"];
            422: components["responses"]["GeoRouteFileRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    exportRouteFile: {
        parameters: {
            query: {
                format: components["schemas"]["RouteFileFormat"];
                route_revision_id: components["schemas"]["Uuid"];
            };
            header?: never;
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExportedRouteFile"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteReadConflict"];
            422: components["responses"]["GeoRouteFileRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    updateRouteObjectText: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateRouteObjectText"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UpdatedRouteObjectText"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteConflict"];
            422: components["responses"]["GeoGeometryRestricted"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    interpretAiTripDialog: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AiTripDialogRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AiTripDialogInterpretation"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
        };
    };
    previewAiRoadTrip: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    road_trip_token: string;
                };
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AiTripPreview"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"] & {
                        status?: 409;
                        code?: "AI_PREVIEW_STALE";
                    };
                };
            };
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"] & {
                        code?: "AI_DESTINATION_NOT_FOUND" | "AI_DESTINATION_AMBIGUOUS" | "AI_TRIP_DURATION_TOO_SHORT" | "ROUTE_BUILD_UNAVAILABLE" | "AI_ROAD_TRIP_FERRY_UNAVAILABLE";
                    };
                };
            };
            429: components["responses"]["IdentityRateLimited"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    previewAiTrip: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AiTripPreviewRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AiTripPreview"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"] & {
                        status?: 422;
                        code?: "AI_DESTINATION_NOT_FOUND" | "AI_DESTINATION_AMBIGUOUS" | "ROUTE_BUILD_UNAVAILABLE" | "AI_TRIP_DURATION_TOO_SHORT";
                    };
                };
            };
            429: components["responses"]["IdentityRateLimited"];
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"] & {
                        status?: 503;
                        code?: "DEPENDENCY_UNAVAILABLE";
                    };
                };
            };
        };
    };
    avoidAiTripPreviewBorders: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AiTripPreviewConfirmationRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AiTripPreview"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"] & {
                        status?: 422;
                        code?: "ROUTE_BUILD_UNAVAILABLE" | "AI_TRIP_DURATION_TOO_SHORT";
                    };
                };
            };
            429: components["responses"]["IdentityRateLimited"];
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    confirmAiTripPreview: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AiTripPreviewConfirmationRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AiTripPreviewConfirmation"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"] & {
                        status?: 409;
                        code?: "AI_PREVIEW_STALE";
                    };
                };
            };
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"] & {
                        code?: "AI_ROAD_TRIP_PREVIEW_ONLY";
                    };
                };
            };
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"] & {
                        status?: 503;
                        code?: "DEPENDENCY_UNAVAILABLE";
                    };
                };
            };
        };
    };
    recalculateAiTripPreview: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AiTripPreviewRecalculationRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AiTripPreview"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"] & {
                        status?: 409;
                        code?: "AI_PREVIEW_STALE";
                    };
                };
            };
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"] & {
                        status?: 422;
                        code?: "ROUTE_BUILD_UNAVAILABLE";
                    };
                };
            };
            429: components["responses"]["IdentityRateLimited"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    readAiTripPreviewPlaces: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AiTripPreviewPlacesRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AiTripPreviewPlaces"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
        };
    };
    previewRouteTrack: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RouteTrackPreviewRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RouteTrackPreview"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    splitTrack: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                trackId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SplitCommand"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SplitResult"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteConflict"];
            422: components["responses"]["GeoSplitRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    mergeTracks: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                routeId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MergeCommand"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MergeResult"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteConflict"];
            422: components["responses"]["GeoMergeRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    reorderRoutePoints: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RouteReorderCommand"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadableRouteDraft"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteConflict"];
            422: components["responses"]["GeoReorderRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    previewRouteReorder: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RouteReorderCommand"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RouteReorderPreview"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteReadConflict"];
            422: components["responses"]["GeoReorderPreviewRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    previewRouteTrackDeletion: {
        parameters: {
            query: {
                route_revision_id: components["parameters"]["RouteDraftReadRevision"];
            };
            header?: never;
            path: {
                routeId: components["parameters"]["RouteId"];
                trackId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RouteTrackDeletionPreview"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteReadConflict"];
            422: components["responses"]["GeoGeometryRestricted"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    deleteRouteTrack: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RouteTrackDeletionCommand"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadableRouteDraft"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteConflict"];
            422: components["responses"]["GeoGeometryRestricted"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    recalculateRouteElevation: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RouteElevationCommand"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadableRouteDraft"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteConflict"];
            422: components["responses"]["GeoGeometryRestricted"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    copyRouteDay: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RouteDayCopyCommand"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RouteDayCopyResult"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["RouteDayCopyConflict"];
            422: components["responses"]["RouteDayCopyRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    connectRouteGap: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RouteGapConnectionCommand"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadableRouteDraft"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteConflict"];
            422: components["responses"]["GeoGapConnectionRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    restoreRouteDraft: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                routeId: components["parameters"]["RouteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RestoreRouteDraft"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadableRouteDraft"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoRouteConflict"];
            422: components["responses"]["GeoGeometryRestricted"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listPoiCategories: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiCategories"];
                };
            };
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listPoiSaves: {
        parameters: {
            query?: {
                cursor?: components["parameters"]["Cursor"];
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoiSave: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["PoiSaveStatus"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    setPoiSave: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiSaveUpdate"];
            };
        };
        responses: {
            200: components["responses"]["PoiSaveStatus"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["PoiSaveCollectionsChanged"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listPoiCollections: {
        parameters: {
            query?: {
                cursor?: components["parameters"]["Cursor"];
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiCollectionPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    createPoiCollection: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiCollectionName"];
            };
        };
        responses: {
            201: components["responses"]["PoiCollectionResult"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["PoiCollectionKeyConflict"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    renamePoiCollection: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                collectionId: components["parameters"]["PoiCollectionId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiCollectionName"];
            };
        };
        responses: {
            200: components["responses"]["PoiCollectionResult"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    deletePoiCollection: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                collectionId: components["parameters"]["PoiCollectionId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: components["responses"]["PoiCollectionMutation"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listPoiCollectionPlaces: {
        parameters: {
            query?: {
                cursor?: components["parameters"]["Cursor"];
                limit?: number;
            };
            header?: never;
            path: {
                collectionId: components["parameters"]["PoiCollectionId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiCollectionPlacesPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    addPoiCollectionPlace: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                collectionId: components["parameters"]["PoiCollectionId"];
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: components["responses"]["PoiCollectionMutation"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    removePoiCollectionPlace: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                collectionId: components["parameters"]["PoiCollectionId"];
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: components["responses"]["PoiCollectionMutation"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listPoiAuthorSubscriptions: {
        parameters: {
            query?: {
                cursor?: components["parameters"]["Cursor"];
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiAuthorSubscriptionPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getPoiAuthorSubscription: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                authorId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["PoiAuthorSubscriptionStatusResult"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["IdentityNotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    setPoiAuthorSubscription: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                authorId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiAuthorSubscriptionStatus"];
            };
        };
        responses: {
            200: components["responses"]["PoiAuthorSubscriptionStatusResult"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["IdentityNotFound"];
            503: components["responses"]["IdentityUnavailable"];
        };
    };
    getPoiSaveCount: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "no-store";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiSaveCount"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoiTripUseCount: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "no-store";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiTripUseCount"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    recordPoiView: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listOwnPoiViewCounts: {
        parameters: {
            query: {
                poi_ids: components["schemas"]["Uuid"][];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OwnPoiViewCounts"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getOwnPoiStatistics: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OwnPoiStatistics"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoiRating: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["PoiRatingResult"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    putPoiRating: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PutPublicPoiRating"];
            };
        };
        responses: {
            200: components["responses"]["PoiRatingResult"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["PoiRatingForbidden"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["PoiRatingConflict"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getTripPoiRating: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["PoiRatingResult"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    putTripPoiRating: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PutTripPoiRating"];
            };
        };
        responses: {
            200: components["responses"]["PoiRatingResult"];
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["PoiRatingForbidden"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["PoiRatingConflict"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoiDiscussion: {
        parameters: {
            query?: {
                cursor?: string;
                limit?: number;
            };
            header?: never;
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiDiscussionPage"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    likePoi: {
        parameters: {
            query: {
                position_revision_id: components["schemas"]["Uuid"];
            };
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiDiscussionMetrics"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    unlikePoi: {
        parameters: {
            query: {
                position_revision_id: components["schemas"]["Uuid"];
            };
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiDiscussionMetrics"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    createPoiComment: {
        parameters: {
            query: {
                position_revision_id: components["schemas"]["Uuid"];
            };
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FeedCommentEdit"];
            };
        };
        responses: {
            201: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiDiscussionComment"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["TravelKeyReused"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoiComment: {
        parameters: {
            query?: {
                position_revision_id?: components["schemas"]["Uuid"];
            };
            header?: never;
            path: {
                poiId: components["parameters"]["PoiId"];
                commentId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiDiscussionComment"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    updatePoiComment: {
        parameters: {
            query: {
                position_revision_id: components["schemas"]["Uuid"];
            };
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
                commentId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FeedCommentEdit"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiDiscussionComment"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    deletePoiComment: {
        parameters: {
            query: {
                position_revision_id: components["schemas"]["Uuid"];
            };
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
                commentId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    reportPoiComment: {
        parameters: {
            query: {
                position_revision_id: components["schemas"]["Uuid"];
            };
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
                commentId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FeedCommentReportInput"];
            };
        };
        responses: {
            201: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiCommentReportReceipt"];
                };
            };
            400: components["responses"]["IdentityInvalidRequest"];
            401: components["responses"]["IdentitySessionRequired"];
            403: components["responses"]["IdentityCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["TravelKeyReused"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listPois: {
        parameters: {
            query: {
                scope: "global" | "mine" | "trip";
                trip_id?: components["schemas"]["Uuid"];
                q?: string;
                bbox?: components["parameters"]["Bbox"];
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiPage"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    searchPois: {
        parameters: {
            query: {
                q: string;
                scope: "global" | "mine" | "trip";
                trip_id?: components["schemas"]["Uuid"];
                bbox?: components["parameters"]["Bbox"];
                near?: string;
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: components["schemas"]["PoiSearchHit"][];
                    };
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    searchTripPlaces: {
        parameters: {
            query: {
                q: string;
                near?: string;
            };
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripPlaceSearch"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            429: components["responses"]["GeoPlaceSearchRateLimited"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    readTripPlaceSearchPoi: {
        parameters: {
            query: {
                scope: "all" | "global" | "mine" | "trip";
            };
            header?: never;
            path: {
                tripId: components["parameters"]["TripId"];
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control"?: "private, no-store";
                    Vary?: "Cookie";
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TripPlaceSearchPoi"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    checkPoiDuplicates: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreatePoiRequest"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: components["schemas"]["PoiDuplicateHit"][];
                        review_token: string;
                    };
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            422: components["responses"]["GeoPoiCreationRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    createPoiReport: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreatePoiReport"];
            };
        };
        responses: {
            200: components["responses"]["ExistingPoiReportReceipt"];
            201: components["responses"]["NewPoiReportReceipt"];
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiReportConflict"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoiReport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                reportId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["PoiReportPrivateCache"];
                    Vary: components["headers"]["PoiReportViewerVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiReportStatus"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listPoiReportCases: {
        parameters: {
            query?: {
                state?: components["schemas"]["PoiReportState"];
                priority?: boolean;
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["PoiReportPrivateCache"];
                    Vary: components["headers"]["PoiReportViewerVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiReportCasePage"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoiReportCase: {
        parameters: {
            query?: {
                reports_cursor?: string;
                reports_limit?: number;
            };
            header?: never;
            path: {
                caseId: components["parameters"]["PoiReportCaseId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["PoiReportPrivateCache"];
                    Vary: components["headers"]["PoiReportViewerVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiReportCaseDetail"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    decidePoiReportCase: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                caseId: components["parameters"]["PoiReportCaseId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DecidePoiReportCase"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["PoiReportPrivateCache"];
                    Vary: components["headers"]["PoiReportViewerVary"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiReportDecisionReceipt"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiReportCaseConflict"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    viewPoiReportEvidencePhoto: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                caseId: components["parameters"]["PoiReportCaseId"];
                mediaId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ViewPoiReportEvidencePhoto"];
            };
        };
        responses: {
            200: {
                headers: {
                    "Cache-Control": components["headers"]["PoiReportPrivateCache"];
                    Vary: components["headers"]["PoiReportViewerVary"];
                    "X-Content-Type-Options": "nosniff";
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                    "image/png": string;
                    "image/webp": string;
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiReportCaseConflict"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    createPoiDuplicateReport: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreatePoiDuplicateReport"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiDuplicateReportReceipt"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoKeyReused"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoiDuplicateReport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                reportId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiDuplicateReportStatus"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listPoiDuplicateCases: {
        parameters: {
            query?: {
                state?: components["schemas"]["PoiDuplicateCaseState"];
                cursor?: string;
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiDuplicateCasePage"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoiDuplicateCase: {
        parameters: {
            query?: {
                reports_cursor?: string;
                reports_limit?: number;
            };
            header?: never;
            path: {
                caseId: components["parameters"]["PoiDuplicateCaseId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiDuplicateCaseDetail"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    decidePoiDuplicateCase: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                caseId: components["parameters"]["PoiDuplicateCaseId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DecidePoiDuplicateCase"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiDuplicateDecisionReceipt"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiDuplicateCaseConflict"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listPoiPublications: {
        parameters: {
            query: {
                limit?: components["parameters"]["Limit"];
                cursor?: string;
                scope: "mine" | "moderation";
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiPublicationPage"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    listPoiPublicationsByAuthor: {
        parameters: {
            query?: {
                limit?: components["parameters"]["Limit"];
                cursor?: string;
            };
            header?: never;
            path: {
                authorId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiAuthorShowcasePage"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoiPublication: {
        parameters: {
            query?: {
                scope?: "moderation";
            };
            header?: never;
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiPublication"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    savePoiPublication: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SavePoiPublication"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiPublication"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiConflict"];
            422: components["responses"]["GeoPoiCreationRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    checkPoiPublicationDuplicates: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiPublicationDuplicateCheck"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiConflict"];
            422: components["responses"]["GeoPoiCreationRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    submitPoiPublication: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SubmitPoiPublication"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiPublication"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiConflict"];
            422: components["responses"]["GeoPoiCreationRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    decidePoiPublication: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DecidePoiPublication"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiPublication"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiPublicationDecisionConflict"];
            422: components["responses"]["GeoPoiCreationRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    withdrawPoiPublication: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiPublicationRevision"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiPublication"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiConflict"];
            422: components["responses"]["GeoPoiCreationRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    cancelPoiPublication: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiPublicationRevision"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiPublication"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiConflict"];
            422: components["responses"]["GeoPoiCreationRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    uploadPoiPublicationPhoto: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiPublicationPhotoUpload"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiMedia"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiConflict"];
            422: components["responses"]["GeoPoiCreationRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoiPublicationPhoto: {
        parameters: {
            query?: {
                scope?: "moderation";
            };
            header?: never;
            path: {
                poiId: components["parameters"]["PoiId"];
                mediaId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                    "image/png": string;
                    "image/webp": string;
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    removePoiPublicationPhoto: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                poiId: components["parameters"]["PoiId"];
                mediaId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiPublicationPhotoRevision"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiPublication"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiConflict"];
            422: components["responses"]["GeoPoiCreationRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    getPoi: {
        parameters: {
            query?: {
                scope?: components["parameters"]["PoiPublicScope"];
            };
            header?: never;
            path: {
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Poi"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            404: components["responses"]["GeoNotFound"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    createPoi: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreatePoiRequest"];
            };
        };
        responses: {
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Poi"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiDuplicateConflict"];
            422: components["responses"]["GeoPoiCreationRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    attachExistingPoi: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
                poiId: components["parameters"]["PoiId"];
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    category_id: components["schemas"]["Uuid"];
                    name: string;
                    position: components["schemas"]["LonLat"];
                    review_token: string;
                };
            };
        };
        responses: {
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiAttachmentConflict"];
            422: components["responses"]["GeoPoiScopeRestricted"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    previewTripPoiReplacement: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiReplacementPair"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiReplacementPreview"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiMerged"];
            422: components["responses"]["GeoPoiReplacementRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    replaceTripPoi: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PoiReplacementConfirmation"];
            };
        };
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiReplacementResult"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiReplacementPreviewConflict"];
            422: components["responses"]["GeoPoiReplacementRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
    undoTripPoiReplacement: {
        parameters: {
            query?: never;
            header: {
                Origin: components["parameters"]["IdentityOrigin"];
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                tripId: components["parameters"]["TripId"];
                operationId: components["schemas"]["Uuid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PoiReplacementResult"];
                };
            };
            400: components["responses"]["GeoInvalidRequest"];
            401: components["responses"]["GeoSessionRequired"];
            403: components["responses"]["GeoCsrfRejected"];
            404: components["responses"]["GeoNotFound"];
            409: components["responses"]["GeoPoiReplacementUndoConflict"];
            422: components["responses"]["GeoPoiReplacementRejected"];
            503: components["responses"]["GeoUnavailable"];
        };
    };
}
